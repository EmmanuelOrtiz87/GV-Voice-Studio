/**
 * apps/voice-studio/server/http.ts
 *
 * HTTP surface del Voice Studio nativo del stack GV.
 *
 * Endpoints:
 *   GET    /api/voice-studio/samples                — lista de samples registrados
 *   GET    /api/voice-studio/samples/:id            — meta de un sample
 *   POST   /api/voice-studio/samples                — crea sample (upload WAV + opcional tone.pkl + refText)
 *   PATCH  /api/voice-studio/samples/:id            — update de label/lang/refText
 *   DELETE /api/voice-studio/samples/:id            — borra sample (rm -rf del dir)
 *   POST   /api/voice-studio/clone                 — clona texto con un sample (devuelve wav path)
 *   GET    /api/voice-studio/file/:sampleId/:name   — sirve ref.wav o wav clonado
 *   GET    /api/voice-studio/health                 — health check + capabilities (qué engines están up)
 *
 * Voicebox bridge (sidecar MIT opcional — jamiepine/voicebox :17493):
 *   GET    /api/voice-studio/voicebox/status        — up/down del sidecar
 *   GET    /api/voice-studio/voicebox/presets       — voces preset (kokoro / qwen_custom_voice)
 *   POST   /api/voice-studio/voicebox/bridge        — publica sample nuestro como profile de Voicebox
 *   POST   /api/voice-studio/clone (mode=voicebox)  — genera con 8 engines (preset o cross-engine cloning)
 * Historial:
 *   GET    /api/voice-studio/generations            — lista generaciones previas
 *   GET    /api/voice-studio/generations/:id/wav    — audio guardado
 *   DELETE /api/voice-studio/generations/:id        — borra entrada + wav
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import {
  CoquiXtsProvider,
  OpenVoiceV2Provider,
  F5TtsProvider,
} from '@gentle-vanguard/gv-shorts-core';
import { consentOf, changeConsent, authorizedFetch, ConsentRequired } from './consent.js';
import { json, readBody } from './server.js';
import {
  listSamples,
  getSample,
  createSample,
  updateSampleMeta,
  deleteSample,
  type VoiceSampleMeta,
} from './voice-store.js';
import {
  voiceboxUp,
  voiceboxBaseUrl,
  listPresetVoices,
  bridgeSampleToVoicebox,
  voiceboxGenerate,
  type VoiceboxPresetVoice,
} from './voicebox.js';
import {
  recordGeneration,
  listGenerations,
  getGenerationWavPath,
  deleteGeneration,
} from './generations.js';
import {
  applyAudioEdit,
  backupOriginalIfNeeded,
  restoreOriginal,
  type AudioEditPlan,
} from './audio-editor.js';
import { updateSampleAudioMeta } from './voice-store.js';
import { estimateWavDurationMs } from '@gentle-vanguard/gv-shorts-core';
import { referenceMode, voiceReference } from './reference.js';

const ALLOWED_ENGINES = ['coqui-xtts', 'openvoice-v2', 'f5-tts'] as const;
type AllowedEngine = (typeof ALLOWED_ENGINES)[number];

function envOpt(key: string): string | undefined {
  const v = process.env[key];
  if (!v) return undefined;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Comprueba reachability del sidecar sin asumir un endpoint específico del engine. */
export async function probeEngine(baseUrl: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetchImpl(baseUrl, { method: 'GET', signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function denied(res: ServerResponse): true {
  json(res, 403, { code: 'CONSENT_REQUIRED', error: 'La muestra requiere autorización vigente. Revisá Muestras.' });
  return true;
}

function engineFromSample(meta: VoiceSampleMeta, fetchImpl: typeof fetch): CoquiXtsProvider | OpenVoiceV2Provider | F5TtsProvider {
  const xttsUrl = envOpt('GV_SHORTS_XTTS_URL');
  const openvoiceUrl = envOpt('GV_SHORTS_OPENVOICE_URL');
  const f5Url = envOpt('GV_SHORTS_F5TTS_URL');
  if (meta.engine === 'coqui-xtts') {
    if (!xttsUrl) throw new Error('engine coqui-xtts requires GV_SHORTS_XTTS_URL');
    return new CoquiXtsProvider({ fetchImpl, baseUrl: xttsUrl, speakerSamplePath: meta.refPath });
  }
  if (meta.engine === 'openvoice-v2') {
    if (!openvoiceUrl) throw new Error('engine openvoice-v2 requires GV_SHORTS_OPENVOICE_URL');
    if (!meta.tonePath) throw new Error('sample missing tonePath');
    return new OpenVoiceV2Provider({ fetchImpl, baseUrl: openvoiceUrl, toneColorPath: meta.tonePath });
  }
  if (meta.engine !== 'f5-tts') throw new Error('Motor desconocido');
  if (!f5Url) throw new Error('engine f5-tts requires GV_SHORTS_F5TTS_URL');
  if (!meta.refText) throw new Error('sample missing refText (required for F5-TTS)');
  return new F5TtsProvider({ fetchImpl, baseUrl: f5Url, refAudioPath: meta.refPath, refText: meta.refText });
}

interface MultipartParseResult {
  fields: Record<string, string>;
  files: Record<string, { filename: string; bytes: Uint8Array }>;
}

/**
 * Parser minimalista de multipart/form-data. Soporta campos normales + archivos binarios.
 * Sin dependencias externas — usa el parser nativo de Node (busca boundary en Content-Type).
 */
async function parseMultipart(req: IncomingMessage): Promise<MultipartParseResult> {
  const ctype = req.headers['content-type'] ?? '';
  const m = ctype.match(/boundary=(?:"([^"]+)"|([^;]+))/);
  if (!m) throw new Error('multipart boundary not found');
  const boundary = `--${m[1] ?? m[2]}`;
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks);
  const parts = raw.toString('binary').split(boundary);
  const fields: Record<string, string> = {};
  const files: Record<string, { filename: string; bytes: Uint8Array }> = {};
  for (const part of parts) {
    if (!part || part === '--\n' || part === '--\r\n' || part.trim() === '--') continue;
    const trimmed = part.replace(/^\r\n/, '').replace(/\r\n$/, '');
    const headerEnd = trimmed.indexOf('\r\n\r\n');
    if (headerEnd < 0) continue;
    const headerBlock = trimmed.slice(0, headerEnd);
    const body = trimmed.slice(headerEnd + 4);
    const nameMatch = headerBlock.match(/Content-Disposition: form-data; name="([^"]+)"(?:; filename="([^"]+)")?/);
    if (!nameMatch) continue;
    const fieldName = nameMatch[1]!;
    const filename = nameMatch[2];
    if (filename) {
      files[fieldName] = {
        filename,
        bytes: new Uint8Array(Buffer.from(body, 'binary')),
      };
    } else {
      fields[fieldName] = Buffer.from(body, 'binary').toString('utf8');
    }
  }
  return { fields, files };
}

function sampleToJson(meta: VoiceSampleMeta): Record<string, unknown> {
  return {
    id: meta.id,
    label: meta.label,
    lang: meta.lang,
    engine: meta.engine,
    refText: meta.refText ?? null,
    expressiveText: meta.expressiveText ?? null,
    naturalText: meta.naturalText ?? null,
    clipText: meta.clipText ?? null,
    ownerId: meta.ownerId,
    createdAt: meta.createdAt,
    sizeBytes: meta.sizeBytes ?? 0,
    durationMs: meta.durationMs ?? null,
    hasTone: Boolean(meta.tonePath),
    consent: consentOf(meta),
    refFilename: path.basename(meta.refPath),
  };
}

export function createVoiceStudioHandler() {
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const p = url.pathname;
    if (!p.startsWith('/api/voice-studio/')) return false;

    // ── GET /api/voice-studio/health ─────────────────────────────────────
    if (req.method === 'GET' && p === '/api/voice-studio/health') {
      const configured = {
        'coqui-xtts': envOpt('GV_SHORTS_XTTS_URL'),
        'openvoice-v2': envOpt('GV_SHORTS_OPENVOICE_URL'),
        'f5-tts': envOpt('GV_SHORTS_F5TTS_URL'),
        voicebox: voiceboxBaseUrl(),
      };
      const entries = await Promise.all(
        Object.entries(configured).map(async ([engine, baseUrl]) => [
          engine,
          engine === 'voicebox' ? await voiceboxUp() : baseUrl ? await probeEngine(baseUrl) : false,
        ] as const),
      );
      json(res, 200, {
        ok: true,
        engines: Object.fromEntries(entries),
        configured: Object.fromEntries(
          Object.entries(configured).map(([engine, baseUrl]) => [engine, Boolean(baseUrl)]),
        ),
      });
      return true;
    }

    // ── GET /api/voice-studio/voicebox/status ────────────────────────────
    // Voicebox corre en su puerto propio (default :17493) — probe específico.
    if (req.method === 'GET' && p === '/api/voice-studio/voicebox/status') {
      const up = await voiceboxUp();
      let models: unknown = null;
      if (up) {
        try {
          const response = await fetch(`${voiceboxBaseUrl()}/models/status`, { signal: AbortSignal.timeout(5000) });
          if (response.ok) models = (await response.json() as { models: unknown }).models;
        } catch { /* API reachability does not imply model readiness. */ }
      }
      json(res, 200, { ok: true, up, baseUrl: voiceboxBaseUrl(), models });
      return true;
    }

    if (req.method === 'POST' && p === '/api/voice-studio/voicebox/models/download') {
      try {
        const body = await readBody(req) as { modelName?: string } | null;
        if (!body || typeof body.modelName !== 'string') { json(res, 400, { error: 'Modelo requerido' }); return true; }
        const status = await fetch(`${voiceboxBaseUrl()}/models/status`, { signal: AbortSignal.timeout(5000) });
        if (!status.ok) throw new Error(`Estado de modelos HTTP ${status.status}`);
        const known = await status.json() as { models: Array<{ model_name: string }> };
        if (!known.models.some((model) => model.model_name === body.modelName)) {
          json(res, 400, { error: 'Modelo desconocido' }); return true;
        }
        const response = await fetch(`${voiceboxBaseUrl()}/models/download`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model_name: body.modelName }), signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error(`Descarga de modelo HTTP ${response.status}`);
        json(res, 202, { ok: true });
      } catch (err) { json(res, 502, { error: (err as Error).message }); }
      return true;
    }

    const consentMatch = p.match(/^\/api\/voice-studio\/samples\/([A-Za-z0-9_-]+)\/consent$/);
    if (req.method === 'POST' && consentMatch) {
      const origin = req.headers.origin;
      if ((origin !== undefined && !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin)) ||
          req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') {
        json(res, 403, { error: 'Solo se permite registrar autorizaciones en local.' });
        return true;
      }
      const body = await readBody(req);
      const meta = await getSample(consentMatch[1]!);
      if (!meta) { json(res, 404, { error: 'sample no encontrado' }); return true; }
      const status = changeConsent(meta, body);
      json(res, status, status === 200 ? { consent: consentOf(meta) } : { error: 'No se pudo guardar la autorización.' });
      return true;
    }

    const preview = p.match(/^\/api\/voice-studio\/samples\/([A-Za-z0-9_-]+)\/reference$/);
    if (req.method === 'GET' && preview) {
      const meta = await getSample(preview[1]!);
      if (!meta) { json(res, 404, { error: 'sample no encontrado' }); return true; }
      if (consentOf(meta).status !== 'active') { json(res, 403, { error: 'Falta autorización' }); return true; }
      const { bytes } = voiceReference(await fs.readFile(meta.refPath), referenceMode(url.searchParams.get('reference')));
      res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': bytes.length });
      res.end(bytes);
      return true;
    }

    const transcribeMatch = p.match(/^\/api\/voice-studio\/samples\/([A-Za-z0-9_-]+)\/transcribe$/);
    if (req.method === 'POST' && transcribeMatch) {
      const meta = await getSample(transcribeMatch[1]!);
      if (!meta) { json(res, 404, { error: 'sample no encontrado' }); return true; }
      try {
        const send = authorizedFetch(meta);
        const form = new FormData();
        const { bytes } = voiceReference(await fs.readFile(meta.refPath), referenceMode(url.searchParams.get('reference')));
        form.append('file', new Blob([bytes as BlobPart], { type: 'audio/wav' }), 'ref.wav');
        form.append('language', meta.lang);
        form.append('model', 'base');
        const response = await send(`${voiceboxBaseUrl()}/transcribe`, {
          method: 'POST', body: form, signal: AbortSignal.timeout(180_000),
        });
        const out = await response.json() as { text?: string };
        if (response.status === 202) { json(res, 409, { error: 'Whisper Base se está descargando. Esperá y volvé a transcribir.' }); return true; }
        if (!response.ok || !out.text?.trim()) throw new Error(`Transcripción local HTTP ${response.status}`);
        // Preview only: the owner can correct it before explicitly saving metadata.
        json(res, 200, { text: out.text });
      } catch (err) { if (err instanceof ConsentRequired) return denied(res); json(res, 502, { error: (err as Error).message }); }
      return true;
    }

    // ── GET /api/voice-studio/voicebox/presets?engine= ───────────────────
    if (req.method === 'GET' && p === '/api/voice-studio/voicebox/presets') {
      const engine = url.searchParams.get('engine');
      if (engine !== 'kokoro' && engine !== 'qwen_custom_voice') {
        json(res, 400, { error: 'engine debe ser kokoro o qwen_custom_voice' });
        return true;
      }
      try {
        const voices = await listPresetVoices(engine);
        json(res, 200, { ok: true, engine, voices: voices as VoiceboxPresetVoice[] });
      } catch (err) {
        json(res, 502, { error: `voicebox no responde: ${(err as Error).message}` });
      }
      return true;
    }

    // ── POST /api/voice-studio/voicebox/bridge ───────────────────────────
    // Cross-engine cloning: publica un sample nuestro como voice profile de
    // Voicebox (`GV <sampleId>`), idempotente.
    if (req.method === 'POST' && p === '/api/voice-studio/voicebox/bridge') {
      const body = (await readBody(req)) as Record<string, unknown> | null;
      const sampleId = typeof body?.sampleId === 'string' ? body.sampleId : '';
      const meta = sampleId ? await getSample(sampleId) : null;
      if (!meta) {
        json(res, 400, { error: 'falta sampleId válido' });
        return true;
      }
      try {
        const bridged = await bridgeSampleToVoicebox(meta, {
          fetchImpl: authorizedFetch(meta),
          readFile: (fp) => fs.readFile(fp),
        });
        json(res, 200, { ok: true, ...bridged, baseUrl: voiceboxBaseUrl() });
      } catch (err) {
        if (err instanceof ConsentRequired) return denied(res);
        json(res, 502, { error: (err as Error).message });
      }
      return true;
    }

    // ── GET /api/voice-studio/samples ────────────────────────────────────
    if (req.method === 'GET' && p === '/api/voice-studio/samples') {
      const all = await listSamples();
      const samples = await Promise.all(all.map(async (meta) => sampleToJson({
        ...meta, durationMs: meta.durationMs ?? await estimateWavDurationMs(meta.refPath),
      })));
      json(res, 200, { samples });
      return true;
    }

    // ── GET /api/voice-studio/samples/:id ────────────────────────────────
    const getMatch = p.match(/^\/api\/voice-studio\/samples\/([A-Za-z0-9_-]+)$/);
    if (req.method === 'GET' && getMatch) {
      const meta = await getSample(getMatch[1]!);
      if (!meta) {
        json(res, 404, { error: 'sample no encontrado' });
        return true;
      }
      json(res, 200, { sample: sampleToJson(meta) });
      return true;
    }

    // ── POST /api/voice-studio/samples ───────────────────────────────────
    if (req.method === 'POST' && p === '/api/voice-studio/samples') {
      const ctype = req.headers['content-type'] ?? '';
      if (!ctype.startsWith('multipart/form-data')) {
        json(res, 400, { error: 'Content-Type debe ser multipart/form-data' });
        return true;
      }
      let parsed: MultipartParseResult;
      try {
        parsed = await parseMultipart(req);
      } catch (err) {
        json(res, 400, { error: `multipart parse failed: ${(err as Error).message}` });
        return true;
      }
      const refFile = parsed.files['ref'];
      if (!refFile) {
        json(res, 400, { error: 'falta file "ref" (WAV de referencia)' });
        return true;
      }
      const label = (parsed.fields['label'] ?? '').trim();
      const lang = (parsed.fields['lang'] ?? 'es').trim();
      const engineRaw = (parsed.fields['engine'] ?? '').trim() as AllowedEngine;
      const ownerId = (parsed.fields['ownerId'] ?? 'unknown').trim();
      const refText = parsed.fields['refText'];
      if (!label) {
        json(res, 400, { error: 'falta field "label"' });
        return true;
      }
      if (!ALLOWED_ENGINES.includes(engineRaw)) {
        json(res, 400, { error: `engine debe ser uno de ${ALLOWED_ENGINES.join(', ')}` });
        return true;
      }
      const toneFile = parsed.files['tone'];
      try {
        const meta = await createSample({
          label,
          lang,
          engine: engineRaw,
          refBytes: refFile.bytes,
          ...(refText ? { refText } : {}),
          ...(toneFile ? { toneBytes: toneFile.bytes } : {}),
          ownerId,
        });
        json(res, 201, { ok: true, sample: sampleToJson(meta) });
      } catch (err) {
        json(res, 400, { error: (err as Error).message });
      }
      return true;
    }

    // ── PATCH /api/voice-studio/samples/:id ──────────────────────────────
    const patchMatch = p.match(/^\/api\/voice-studio\/samples\/([A-Za-z0-9_-]+)$/);
    if (req.method === 'PATCH' && patchMatch) {
      const body = (await readBody(req)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        json(res, 400, { error: 'body inválido' });
        return true;
      }
      const updated = await updateSampleMeta(patchMatch[1]!, {
        ...(typeof body.label === 'string' ? { label: body.label } : {}),
        ...(typeof body.lang === 'string' ? { lang: body.lang } : {}),
        ...(typeof body.refText === 'string' ? { refText: body.refText } : {}),
        ...(typeof body.expressiveText === 'string' ? { expressiveText: body.expressiveText } : {}),
        ...(typeof body.naturalText === 'string' ? { naturalText: body.naturalText } : {}),
        ...(typeof body.clipText === 'string' ? { clipText: body.clipText } : {}),
      });
      if (!updated) {
        json(res, 404, { error: 'sample no encontrado' });
        return true;
      }
      json(res, 200, { ok: true, sample: sampleToJson(updated) });
      return true;
    }

    // ── POST /api/voice-studio/samples/:id/process ───────────────────────
    // Editor nativo: trim (startMs/endMs) y/o normalize (peak 0.95 FS).
    // El primer edit respalda el ref.wav como original.wav (recuperable).
    const processMatch = p.match(/^\/api\/voice-studio\/samples\/([A-Za-z0-9_-]+)\/process$/);
    if (req.method === 'POST' && processMatch) {
      const body = (await readBody(req)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        json(res, 400, { error: 'body inválido' });
        return true;
      }
      const meta = await getSample(processMatch[1]!);
      if (!meta) {
        json(res, 404, { error: 'sample no encontrado' });
        return true;
      }
      const plan: AudioEditPlan = {};
      if (body.trim && typeof body.trim === 'object') {
        const tr = body.trim as Record<string, unknown>;
        plan.trim = {
          startMs: typeof tr.startMs === 'number' ? tr.startMs : Number(tr.startMs ?? 0),
          endMs: typeof tr.endMs === 'number' ? tr.endMs : Number(tr.endMs ?? -1),
        };
      }
      if (typeof body.normalize === 'boolean') plan.normalize = body.normalize;
      if (!plan.normalize && !plan.trim) {
        json(res, 400, { error: 'falta trim o normalize en el body' });
        return true;
      }
      try {
        await backupOriginalIfNeeded(meta.refPath);
        const result = await applyAudioEdit(meta.refPath, meta.refPath, plan);
        if (!result.ok) {
          json(res, 400, { error: result.error });
          return true;
        }
        const updated = await updateSampleAudioMeta(meta.id, {
          durationMs: result.durationMs,
          sizeBytes: result.sizeBytes,
        });
        json(res, 200, { ok: true, sample: updated ? sampleToJson(updated) : null });
      } catch (err) {
        json(res, 500, { error: (err as Error).message });
      }
      return true;
    }

    // ── POST /api/voice-studio/samples/:id/restore ───────────────────────
    // Recupera el original.wav respaldado en el primer edit.
    const restoreMatch = p.match(/^\/api\/voice-studio\/samples\/([A-Za-z0-9_-]+)\/restore$/);
    if (req.method === 'POST' && restoreMatch) {
      const meta = await getSample(restoreMatch[1]!);
      if (!meta) {
        json(res, 404, { error: 'sample no encontrado' });
        return true;
      }
      try {
        const restored = await restoreOriginal(meta.refPath);
        if (!restored) {
          // Sin backup: recomputar duración igualmente para devolver meta
          const durationMs = await estimateWavDurationMs(meta.refPath);
          const sizeBytes = (await fs.stat(meta.refPath)).size;
          const updated = await updateSampleAudioMeta(meta.id, { durationMs, sizeBytes });
          json(res, 200, { ok: true, restored: false, sample: updated ? sampleToJson(updated) : null });
          return true;
        }
        const durationMs = await estimateWavDurationMs(meta.refPath);
        const sizeBytes = (await fs.stat(meta.refPath)).size;
        const updated = await updateSampleAudioMeta(meta.id, { durationMs, sizeBytes });
        json(res, 200, { ok: true, restored: true, sample: updated ? sampleToJson(updated) : null });
      } catch (err) {
        json(res, 500, { error: (err as Error).message });
      }
      return true;
    }

    // ── DELETE /api/voice-studio/samples/:id ─────────────────────────────
    const delMatch = p.match(/^\/api\/voice-studio\/samples\/([A-Za-z0-9_-]+)$/);
    if (req.method === 'DELETE' && delMatch) {
      const ok = await deleteSample(delMatch[1]!);
      if (!ok) {
        json(res, 404, { error: 'sample no encontrado' });
        return true;
      }
      json(res, 200, { ok: true });
      return true;
    }

    // ── POST /api/voice-studio/clone ─────────────────────────────────────
    // Modos:
    //   default / 'sample-engine' — clona con el engine del sample (XTTS/OpenVoice/F5)
    //   'voicebox' — genera vía Voicebox sidecar (MIT):
    //     a) con presetVoice → voz preset (ej. 'af_bella' Kokoro, sin sample)
    //     b) con sampleId    → cross-engine cloning (bridga el ref.wav a un
    //        voice profile `GV <sampleId>` y genera con cualquier engine)
    // Toda generación queda registrada en el history (generations.ts).
    if (req.method === 'POST' && p === '/api/voice-studio/clone') {
      const body = (await readBody(req)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        json(res, 400, { error: 'body inválido' });
        return true;
      }
      const mode = body.mode === 'voicebox' ? 'voicebox' : 'sample-engine';
      const sampleId = typeof body.sampleId === 'string' ? body.sampleId : '';
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      const lang = typeof body.lang === 'string' ? body.lang : undefined;
      const voiceboxEngine =
        typeof body.voiceboxEngine === 'string' ? body.voiceboxEngine : undefined;
      const modelSize = body.modelSize === '1.7B' ? '1.7B' : '0.6B';
      const presetVoice = typeof body.presetVoice === 'string' ? body.presetVoice : undefined;
      const instructions =
        typeof body.instructions === 'string' && body.instructions.trim().length > 0
          ? body.instructions.trim()
          : undefined;
      if (text.length < 5) {
        json(res, 400, { error: 'text debe tener ≥ 5 caracteres' });
        return true;
      }
      if (mode === 'voicebox' && !sampleId && !presetVoice) {
        json(res, 400, { error: 'modo voicebox requiere sampleId (clonado) o presetVoice' });
        return true;
      }
      if (mode === 'sample-engine' && !sampleId) {
        json(res, 400, { error: 'falta sampleId' });
        return true;
      }

      // Recodificar historial
      const recordWav = async (
        wavBytes: Uint8Array,
        provider: string,
        voice: string,
        meta: VoiceSampleMeta | null,
      ): Promise<string | null> => {
        try {
          const gen = await recordGeneration({
            wavBytes,
            text,
            provider,
            voice,
            ...(meta ? { sampleId: meta.id, sampleLabel: meta.label } : {}),
            ...(lang ? { lang } : {}),
            ...(voiceboxEngine ? { voiceboxEngine } : {}),
            ...(provider === 'voicebox' && voiceboxEngine === 'qwen' ? { modelSize } : {}),
            ...(instructions ? { instructions } : {}),
          });
          return gen.id;
        } catch (err) {
          // El history no bloquea la generación
          console.error('[voice-studio] generation history record failed', err);
          return null;
        }
      };

      let meta: VoiceSampleMeta | null = null;
      if (sampleId) {
        meta = await getSample(sampleId);
        if (!meta) {
          json(res, 404, { error: 'sample no encontrado' });
          return true;
        }
      }
      try {
        const fetchImpl = meta ? authorizedFetch(meta) : fetch;
        if (mode === 'voicebox') {
          if (presetVoice && (meta || (voiceboxEngine !== 'kokoro' && voiceboxEngine !== 'qwen_custom_voice') ||
              !(await listPresetVoices(voiceboxEngine)).some((v) => v.voice_id === presetVoice))) {
            json(res, 400, { error: 'Elegí una voz del catálogo del motor.' });
            return true;
          }
          let voice = presetVoice ?? '';
          if (!voice && meta) {
            const bridged = await bridgeSampleToVoicebox(meta, { natural: referenceMode(body.reference), fetchImpl, readFile: (fp) => fs.readFile(fp) });
            voice = bridged.profileName;
          }
          const { wavBytes } = await voiceboxGenerate({
            presetOnly: Boolean(presetVoice),
            fetchImpl,
            text,
            voice,
            ...(voiceboxEngine ? { engine: voiceboxEngine } : {}),
            ...(voiceboxEngine === 'qwen' ? { modelSize } : {}),
            ...(instructions ? { instructions } : {}),
            lang: lang || meta?.lang || 'es',
          });
          const generationId = await recordWav(wavBytes, 'voicebox', voice, meta);
          json(res, 200, {
            ok: true,
            provider: 'voicebox',
            ...(voiceboxEngine ? { engine: voiceboxEngine } : {}),
            voice,
            ...(generationId ? { generationId } : {}),
          });
          return true;
        }
        // sample-engine (path original)
        const engine = engineFromSample(meta!, fetchImpl);
        const result = await engine.synthesize({
          text,
          ...(lang ? { lang } : {}),
          ...(instructions ? { instructions } : {}),
        });
        const wavBytes = await fs.readFile(result.wavPath);
        const generationId = await recordWav(new Uint8Array(wavBytes), result.provider, result.voice, meta);
        json(res, 200, {
          ok: true,
          wavPath: result.wavPath,
          provider: result.provider,
          voice: result.voice,
          ...(generationId ? { generationId } : {}),
        });
      } catch (err) {
        if (err instanceof ConsentRequired) return denied(res);
        const msg = (err as Error).message ?? '';
        const isNetwork = /fetch failed|ECONNREFUSED|ENOTFOUND|aborted/i.test(msg);
        const isMissingEngine = /requires GV_SHORTS_/i.test(msg);
        const status = isMissingEngine ? 400 : isNetwork ? 502 : 500;
        const error = isMissingEngine
          ? `${msg}. Levantá el sidecar correspondiente o seteá la env var (ver docs/shorts-voice-cloning.md).`
          : isNetwork
            ? `voicebox no responde: ${msg}`
            : msg;
        json(res, status, { error });
      }
      return true;
    }

    // ── GET /api/voice-studio/generations ────────────────────────────────
    if (req.method === 'GET' && p === '/api/voice-studio/generations') {
      json(res, 200, { generations: await listGenerations() });
      return true;
    }

    // ── GET /api/voice-studio/generations/:id/wav ────────────────────────
    const genWavMatch = p.match(/^\/api\/voice-studio\/generations\/([A-Za-z0-9_-]+)\/wav$/);
    if (req.method === 'GET' && genWavMatch) {
      const id = genWavMatch[1]!;
      const meta = await listGenerations().then((gens) => gens.find((g) => g.id === id));
      if (!meta) {
        json(res, 404, { error: 'generación no encontrada' });
        return true;
      }
      try {
        const wavPath = await getGenerationWavPath(id);
        const stat = await fs.stat(wavPath);
        res.statusCode = 200;
        res.setHeader('content-type', 'audio/wav');
        res.setHeader('content-length', String(stat.size));
        const stream = createReadStream(wavPath);
        stream.pipe(res);
        stream.on('error', () => res.destroy());
      } catch {
        json(res, 404, { error: 'wav no encontrado' });
      }
      return true;
    }

    // ── DELETE /api/voice-studio/generations/:id ─────────────────────────
    const genDelMatch = p.match(/^\/api\/voice-studio\/generations\/([A-Za-z0-9_-]+)$/);
    if (req.method === 'DELETE' && genDelMatch) {
      const ok = await deleteGeneration(genDelMatch[1]!);
      if (!ok) {
        json(res, 404, { error: 'generación no encontrada' });
        return true;
      }
      json(res, 200, { ok: true });
      return true;
    }

    // ── GET /api/voice-studio/file/:sampleId/:name ───────────────────────
    const fileRouteMatch = p.match(/^\/api\/voice-studio\/file\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_.\-]+)$/);
    if (req.method === 'GET' && fileRouteMatch) {
      const sampleId = fileRouteMatch[1]!;
      const name = fileRouteMatch[2]!;
      if (!sampleId || name.includes('..') || name.startsWith('.')) {
        json(res, 400, { error: 'path inválido' });
        return true;
      }
      const meta = await getSample(sampleId);
      if (!meta) {
        json(res, 404, { error: 'sample no encontrado' });
        return true;
      }
      // Sólo servimos archivos dentro del dir del sample (defense in depth)
      const sampleDir = path.dirname(meta.refPath);
      const filePath = path.resolve(sampleDir, name);
      if (!filePath.startsWith(path.resolve(sampleDir) + path.sep)) {
        json(res, 403, { error: 'acceso denegado' });
        return true;
      }
      try {
        const stat = await fs.stat(filePath);
        if (!stat.isFile()) {
          json(res, 404, { error: 'no encontrado' });
          return true;
        }
        res.statusCode = 200;
        res.setHeader(
          'content-type',
          name.endsWith('.wav') ? 'audio/wav' : name.endsWith('.pkl') ? 'application/octet-stream' : 'application/octet-stream',
        );
        res.setHeader('content-length', String(stat.size));
        res.setHeader('cache-control', 'private, no-store');
        const stream = createReadStream(filePath);
        stream.pipe(res);
        stream.on('error', (err) => {
          console.error('[voice-studio] file stream error', err);
          if (!res.headersSent) json(res, 500, { error: 'stream error' });
          else res.destroy();
        });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          json(res, 404, { error: 'no encontrado' });
        } else {
          json(res, 500, { error: (err as Error).message });
        }
      }
      return true;
    }

    json(res, 404, { error: 'endpoint no encontrado' });
    return true;
  };
}
