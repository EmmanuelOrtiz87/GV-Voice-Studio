/**
 * @gentle-vanguard/gv-shorts-core/providers/openvoice — OpenVoice v2 HTTP wrapper.
 *
 * OpenVoice v2 (MyShell, MIT ✅ permisivo) — voice cloning rápido multilingüe.
 * https://github.com/myshell-ai/OpenVoice
 *
 * Diferencias con Coqui XTTS:
 *   - XTTS: clona con sample de referencia (10-30s WAV) — más preciso, más lento.
 *   - OpenVoice: requiere TONGS del top-level (formante extraction) + texto — más rápido, menos preciso en cloning fino.
 *
 * Activación:
 *   - Levantar OpenVoice v2 server (FastAPI oficial): puerto default 8000.
 *   - Setear `GV_SHORTS_OPENVOICE_URL=http://127.0.0.1:8000` en env.
 *   - (Opcional) `GV_SHORTS_OPENVOICE_TONE=/path/to/tone-color.pkl` — archivo .pkl
 *     precomputado con el sample de referencia.
 *
 * Contrato esperado (FastAPI oficial OpenVoice v2):
 *   POST /voice_clone
 *     multipart:
 *       - audio: text string
 *       - tone: file (formato .pkl)
 *       - language: 'es' | 'en' | ...
 *   response: audio/wav bytes
 */

import { promises as fs } from 'node:fs';
import os from 'node:os';

import type { TtsProvider, TtsResult } from '../types.js';

export interface OpenVoiceV2Config {
  /** Base URL del OpenVoice v2 server (default http://127.0.0.1:8000) */
  baseUrl?: string;
  /** Endpoint path (default '/voice_clone') */
  endpointPath?: string;
  /** Path al .pkl con el tone color precomputado (sample de referencia) */
  toneColorPath: string;
  /** Idioma default si el caller no especifica (default 'es') */
  defaultLang?: string;
  /** Override del fetch (tests / mocks) */
  fetchImpl?: typeof fetch;
}

export class OpenVoiceV2Provider implements TtsProvider {
  readonly name = 'openvoice-v2';
  private readonly baseUrl: string;
  private readonly endpointPath: string;
  private readonly toneColorPath: string;
  private readonly defaultLang: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: OpenVoiceV2Config) {
    if (!config.toneColorPath || config.toneColorPath.trim().length === 0) {
      throw new Error('OpenVoiceV2Provider: toneColorPath is required');
    }
    this.baseUrl = (config.baseUrl ?? process.env.GV_SHORTS_OPENVOICE_URL ?? 'http://127.0.0.1:8000').replace(/\/+$/, '');
    this.endpointPath = config.endpointPath ?? '/voice_clone';
    this.toneColorPath = config.toneColorPath;
    this.defaultLang = config.defaultLang ?? process.env.GV_SHORTS_OPENVOICE_LANG ?? 'es';
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async synthesize(input: { text: string; voice?: string; lang?: string }): Promise<TtsResult> {
    if (!input.text || input.text.trim().length === 0) {
      throw new Error('OpenVoiceV2Provider: empty text');
    }
    const lang = input.lang ?? this.defaultLang;
    // Tone color viene como multipart file desde disco (no se envía el wav crudo)
    const toneBytes = await fs.readFile(this.toneColorPath);
    const form = new FormData();
    form.append('audio', input.text);
    form.append('language', lang);
    form.append('tone', new Blob([toneBytes]), this.toneColorPath.split(/[\\/]/).pop() ?? 'tone.pkl');

    const res = await this.fetchImpl(`${this.baseUrl}${this.endpointPath}`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`openvoice-v2 HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
    const wavBytes = new Uint8Array(await res.arrayBuffer());
    const outPath = `${process.env.TMPDIR ?? os.tmpdir()}/openvoice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`;
    await fs.writeFile(outPath, wavBytes);
    return {
      wavPath: outPath,
      durationMs: 0,
      provider: this.name,
      voice: input.voice ?? 'cloned',
    };
  }
}