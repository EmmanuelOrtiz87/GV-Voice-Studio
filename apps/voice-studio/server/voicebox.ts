/**
 * apps/voice-studio/server/voicebox.ts
 *
 * Bridge cliente contra Voicebox (jamiepine/voicebox, MIT) — sidecar externo
 * opcional en http://127.0.0.1:17493 (override: GV_SHORTS_VOICEBOX_URL).
 *
 * Qué aporta:
 *   - 8 engines TTS extra (Kokoro en CPU, Chatterbox multilingual 23 idiomas,
 *     Chatterbox Turbo con tags [laugh]/[sigh], Qwen3-TTS con instruct).
 *   - Clonación cross-engine: un sample nuestro (ref.wav) se bridga a un voice
 *     profile de Voicebox y queda usable desde cualquiera de sus engines.
 *
 * Contrato verificado contra el source (backend/routes):
 *   GET  /profiles                          — lista perfiles {id, name, ...}
 *   POST /profiles                          — {name (UNIQUE), language, voice_type?}
 *   POST /profiles/{id}/samples             — multipart file + Form reference_text (req)
 *   GET  /profiles/presets/{engine}         — {voices: [{voice_id, name, gender, language}]}
 *   POST /generate                          — {profile_id, text, language, engine?, instruct?}
 *   POST /generate/stream                   — audio/wav; contrato nativo v0.6.0
 *   POST /v1/audio/speech                   — solo bridges OpenAI anteriores; fallback nativo
 *
 * Idempotencia: `GV <sampleId> <sha256(ref.wav)[0:12]>`, preservando versiones anteriores.
 * Resolución: GET /profiles y buscar por nombre → si no existe, crear + subir ref.
 * Así no persistimos nada extra en el store local.
 */

import type { VoiceSampleMeta } from './voice-store.js';
import { voiceReference } from './reference.js';
import { createHash } from 'node:crypto';
import { requestVoiceboxSpeech } from '@gentle-vanguard/gv-shorts-core';

export const VOICEBOX_DEFAULT_URL = 'http://127.0.0.1:17493';

export function voiceboxBaseUrl(): string {
  const v = process.env.GV_SHORTS_VOICEBOX_URL?.trim();
  return (v && v.length > 0 ? v : VOICEBOX_DEFAULT_URL).replace(/\/+$/, '');
}

/** Nombre determinista del voice profile de Voicebox para un sample nuestro. */
export function bridgeProfileName(sampleId: string, referenceBytes?: Uint8Array): string {
  return `GV ${sampleId}${referenceBytes ? ` ${createHash('sha256').update(referenceBytes).digest('hex').slice(0, 12)}` : ''}`;
}

/** Health probe: /profiles responde 2xx; no garantiza que un modelo esté descargado. */
export async function voiceboxUp(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetchImpl(`${voiceboxBaseUrl()}/profiles`, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export interface VoiceboxPresetVoice {
  voice_id: string;
  name: string;
  gender: string;
  language: string;
}

/** Lista voces preset de un engine (hoy: kokoro 50 voces, qwen_custom_voice 9). */
export async function listPresetVoices(
  engine: 'kokoro' | 'qwen_custom_voice',
  fetchImpl: typeof fetch = fetch,
): Promise<VoiceboxPresetVoice[]> {
  const res = await fetchImpl(`${voiceboxBaseUrl()}/profiles/presets/${engine}`);
  if (!res.ok) throw new Error(`voicebox presets HTTP ${res.status}`);
  const body = (await res.json()) as { voices?: VoiceboxPresetVoice[] };
  return body.voices ?? [];
}

interface VoiceboxProfile {
  id: string;
  name: string;
}

async function listProfiles(fetchImpl: typeof fetch): Promise<VoiceboxProfile[]> {
  const res = await fetchImpl(`${voiceboxBaseUrl()}/profiles`);
  if (!res.ok) throw new Error(`voicebox GET /profiles HTTP ${res.status}`);
  return (await res.json()) as VoiceboxProfile[];
}

/**
 * Asegura que el sample nuestro exista como voice profile clonado en Voicebox.
 * Devuelve {profileId, profileName}. Si el perfil ya existe, reutiliza.
 */
export async function bridgeSampleToVoicebox(
  meta: VoiceSampleMeta,
  opts: { natural?: boolean | 'expressive'; readFile: (p: string) => Promise<Uint8Array>; defaultEngine?: string; fetchImpl?: typeof fetch },
): Promise<{ profileId: string; profileName: string }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const { bytes: refBytes, shortened } = voiceReference(await opts.readFile(meta.refPath), opts.natural);
  const referenceText = (shortened ? (opts.natural === 'expressive' ? meta.expressiveText : opts.natural ? meta.naturalText : meta.clipText) : meta.refText)?.trim();
  if (!referenceText) throw new Error('Voicebox requiere la transcripción real de la referencia (refText). Completala en Clonar; el nombre de la voz no es una transcripción.');
  // Normalization/restoration can change a sample's WAV without changing its ID.
  // Keep old profiles intact, but never clone their stale reference afterwards.
  const name = bridgeProfileName(meta.id, refBytes);
  const profiles = await listProfiles(fetchImpl);
  const existing = profiles.find((p) => p.name === name);
  let profile = existing;
  if (existing) {
    const samplesRes = await fetchImpl(`${voiceboxBaseUrl()}/profiles/${existing.id}/samples`);
    if (!samplesRes.ok) throw new Error(`voicebox list samples HTTP ${samplesRes.status}`);
    const samples = await samplesRes.json() as Array<{ id: string; reference_text: string }>;
    if (samples.length > 0) {
      for (const sample of samples) {
        if (sample.reference_text === referenceText) continue;
        const updated = await fetchImpl(`${voiceboxBaseUrl()}/profiles/samples/${sample.id}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ reference_text: referenceText }),
        });
        if (!updated.ok) throw new Error(`voicebox update transcript HTTP ${updated.status}`);
      }
      return { profileId: existing.id, profileName: name };
    }
  } else {
    const createRes = await fetchImpl(`${voiceboxBaseUrl()}/profiles`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name,
        language: normalizeLang(meta.lang),
        voice_type: 'cloned',
        ...(opts.defaultEngine ? { default_engine: opts.defaultEngine } : {}),
      }),
    });
    if (!createRes.ok) {
      const body = await createRes.text().catch(() => '');
      throw new Error(`voicebox create profile HTTP ${createRes.status}: ${body.slice(0, 200)}`);
    }
    profile = (await createRes.json()) as VoiceboxProfile;
  }

  // Subir ref.wav como sample del perfil. reference_text es requerido por
  // Voicebox: nunca sustituir lo dicho por el nombre de la voz.
  const form = new FormData();
  form.append('file', new Blob([refBytes as BlobPart], { type: 'audio/wav' }), 'ref.wav');
  form.append('reference_text', referenceText);
  const sampleRes = await fetchImpl(
    `${voiceboxBaseUrl()}/profiles/${profile!.id}/samples`,
    { method: 'POST', body: form },
  );
  if (!sampleRes.ok) {
    const body = await sampleRes.text().catch(() => '');
    throw new Error(`voicebox upload sample HTTP ${sampleRes.status}: ${body.slice(0, 200)}`);
  }
  return { profileId: profile!.id, profileName: name };
}

/**
 * Genera WAV mediante el adaptador HTTP compartido (REST nativo o bridge anterior).
 * voice puede ser: nombre/id de profile de Voicebox (`GV vs_xxx`), o voz preset
 * (ej. `af_bella` de Kokoro — el adaptador crea/reutiliza su perfil preset).
 */
export async function voiceboxGenerate(opts: {
  presetOnly?: boolean;
  text: string;
  voice: string;
  engine?: string;
  instructions?: string;
  lang?: string;
  modelSize?: '0.6B' | '1.7B';
  fetchImpl?: typeof fetch;
}): Promise<{ wavBytes: Uint8Array }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const wavBytes = await requestVoiceboxSpeech({
    presetOnly: opts.presetOnly === true,
    baseUrl: voiceboxBaseUrl(), text: opts.text, voice: opts.voice,
    engine: opts.engine, instructions: opts.instructions, lang: opts.lang, modelSize: opts.modelSize, fetchImpl,
  });
  return { wavBytes };
}

/** Voicebox sólo acepta códigos de idioma de su lista (pattern de GenerationRequest). */
function normalizeLang(lang: string): string {
  const known = new Set([
    'zh', 'en', 'ja', 'ko', 'de', 'fr', 'ru', 'pt', 'es', 'it', 'he', 'ar',
    'da', 'el', 'fi', 'hi', 'ms', 'nl', 'no', 'pl', 'sv', 'sw', 'tr',
  ]);
  const base = lang.slice(0, 2).toLowerCase();
  return known.has(base) ? base : 'es';
}
