/**
 * @gentle-vanguard/gv-shorts-core/providers/voice-clone — Voice cloning provider (HTTP).
 *
 * Implementa wrapper HTTP para Coqui XTTS v2 (Apache 2.0 ✅ permisivo).
 *
 * Diseño:
 *   - Coqui XTTS corre como sidecar Python local (ej. puerto 8020).
 *   - El provider manda `text + reference_audio_path + language` vía multipart y devuelve wav.
 *   - NO se acopla a Python: cualquier servidor que respete el contrato HTTP funciona
 *     (incluso un mock para tests).
 *   - Patrón "library-first": misma forma que OpenAIWhisperProvider / ElevenLabsProvider.
 *
 * VoiceStudio (ElevenLabs local, AGPL-3.0) NO se absorbe — sigue siendo sidecar externo.
 *
 * Activación:
 *   - Setear `GV_SHORTS_XTTS_URL=http://127.0.0.1:8020` en env (o pasar `baseUrl` directo).
 *   - Setear `GV_SHORTS_XTTS_SAMPLE=/path/to/voice-sample.wav` (10-30s de audio limpio).
 *
 * Contrato esperado del server XTTS (multipart POST):
 *   POST /tts
 *     fields: text, language, speaker_wav (path absoluto o base64)
 *   response: audio/wav bytes
 *
 * Si tu server difiere, override `endpointPath` y `requestBuilder` en el config.
 */

import { promises as fs } from 'node:fs';
import os from 'node:os';

import type { TtsProvider, TtsResult } from '../types.js';

export interface VoiceCloneConfig {
  /** Path al sample de referencia de la voz a clonar (10-30s de audio limpio) */
  speakerSamplePath: string;
  /** Engine a usar (default 'xtts'). Otros engines ('openvoice', 'f5tts') son BACKLOG. */
  engine?: 'xtts' | 'openvoice' | 'f5tts';
  /** Idioma del texto (default 'es') */
  lang?: string;
}

export interface CoquiXtsConfig {
  /** Base URL del server XTTS local (default http://127.0.0.1:8020) */
  baseUrl?: string;
  /** Endpoint path (default '/tts') */
  endpointPath?: string;
  /**
   * Speaker sample path ABSOLUTO. Se envía como multipart field para que el server
   * lo lea (muchos servers XTTS esperan path, no bytes — más eficiente para samples grandes).
   */
  speakerSamplePath: string;
  /** Idioma default si el caller no especifica (default 'es') */
  defaultLang?: string;
  /** Override del builder del request (avanzado: para servers con contrato distinto) */
  requestBuilder?: (input: {
    text: string;
    lang: string;
    speakerSamplePath: string;
  }) => { url: string; init: RequestInit };
  /** Override del fetch (tests / mocks) */
  fetchImpl?: typeof fetch;
}

export class CoquiXtsProvider implements TtsProvider {
  readonly name = 'coqui-xtts';
  private readonly baseUrl: string;
  private readonly endpointPath: string;
  private readonly speakerSamplePath: string;
  private readonly defaultLang: string;
  private readonly requestBuilder: NonNullable<CoquiXtsConfig['requestBuilder']>;
  private readonly fetchImpl: typeof fetch;

  constructor(config: CoquiXtsConfig) {
    if (!config.speakerSamplePath || config.speakerSamplePath.trim().length === 0) {
      throw new Error('CoquiXtsProvider: speakerSamplePath is required');
    }
    this.baseUrl = (config.baseUrl ?? process.env.GV_SHORTS_XTTS_URL ?? 'http://127.0.0.1:8020').replace(/\/+$/, '');
    this.endpointPath = config.endpointPath ?? '/tts';
    this.speakerSamplePath = config.speakerSamplePath;
    this.defaultLang = config.defaultLang ?? process.env.GV_SHORTS_XTTS_LANG ?? 'es';
    this.requestBuilder =
      config.requestBuilder ??
      ((input) => {
        const form = new FormData();
        form.append('text', input.text);
        form.append('language', input.lang);
        form.append('speaker_wav', input.speakerSamplePath);
        return {
          url: `${this.baseUrl}${this.endpointPath}`,
          init: { method: 'POST', body: form },
        };
      });
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async synthesize(input: { text: string; voice?: string; lang?: string }): Promise<TtsResult> {
    if (!input.text || input.text.trim().length === 0) {
      throw new Error('CoquiXtsProvider: empty text');
    }
    const lang = input.lang ?? this.defaultLang;
    const { url, init } = this.requestBuilder({
      text: input.text,
      lang,
      speakerSamplePath: this.speakerSamplePath,
    });
    const res = await this.fetchImpl(url, init);
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`coqui-xtts HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
    const wavBytes = new Uint8Array(await res.arrayBuffer());
    // Persistir a un tmp file (TtsResult.wavPath debe existir físicamente — el
    // composer lee el archivo con fs.readFile).
    const outPath = `${process.env.TMPDIR ?? os.tmpdir()}/coqui-xtts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`;
    await fs.writeFile(outPath, wavBytes);
    return {
      wavPath: outPath,
      durationMs: 0, // El server XTTS podría devolver esto en header; el core lo mide aparte si hace falta
      provider: this.name,
      voice: input.voice ?? 'cloned',
    };
  }
}

/**
 * VoiceCloneProvider (compat shim) — delega a CoquiXtsProvider si la config coincide.
 * Conserva la API previa (`{ speakerSamplePath, engine, lang }`) para no romper imports.
 */
export class VoiceCloneProvider implements TtsProvider {
  readonly name = 'voice-clone';
  private readonly inner: CoquiXtsProvider;
  constructor(opts: {
    speakerSamplePath: string;
    engine?: 'xtts' | 'openvoice' | 'f5tts';
    lang?: string;
  }) {
    if (opts.engine && opts.engine !== 'xtts') {
      throw new Error(
        `VoiceCloneProvider: engine="${opts.engine}" no soportado en Fase 1. ` +
          `Solo 'xtts' (Coqui XTTS) está implementado. Otros engines: BACKLOG.`,
      );
    }
    this.inner = new CoquiXtsProvider({
      speakerSamplePath: opts.speakerSamplePath,
      ...(opts.lang ? { defaultLang: opts.lang } : {}),
    });
  }
  synthesize(input: { text: string; voice?: string; lang?: string }): Promise<TtsResult> {
    return this.inner.synthesize(input);
  }
}
