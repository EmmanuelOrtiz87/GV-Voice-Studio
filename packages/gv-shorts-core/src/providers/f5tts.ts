/**
 * @gentle-vanguard/gv-shorts-core/providers/f5tts — F5-TTS HTTP wrapper.
 *
 * F5-TTS (MIT ✅ permisivo) — voice cloning rápido, foco en calidad + velocidad.
 * https://github.com/SWivid/F5-TTS
 *
 * Diferencias con XTTS/OpenVoice:
 *   - XTTS: clona con sample de referencia (10-30s WAV) — más preciso, más lento.
 *   - OpenVoice v2: requiere tone-color .pkl precomputado.
 *   - F5-TTS: también usa reference WAV, pero más rápido en GPU y multilingüe EN/ZH/JA/ES.
 *
 * Activación:
 *   - Levantar F5-TTS server (FastAPI oficial): puerto default 7860 (Gradio) o 8000 custom.
 *   - Setear `GV_SHORTS_F5TTS_URL=http://127.0.0.1:8000` en env.
 *   - Setear `GV_SHORTS_F5TTS_REF=/path/to/reference.wav` (10s WAV limpio).
 *
 * Contrato esperado (FastAPI F5-TTS oficial):
 *   POST /infer
 *     multipart:
 *       - ref_audio: text file .wav
 *       - ref_text: text string (lo que dice el sample)
 *       - gen_text: text string (lo que se debe sintetizar)
 *   response: audio/wav bytes
 */

import { promises as fs } from 'node:fs';
import os from 'node:os';

import type { TtsProvider, TtsResult } from '../types.js';

export interface F5TtsConfig {
  /** Base URL del F5-TTS server (default http://127.0.0.1:8000) */
  baseUrl?: string;
  /** Endpoint path (default '/infer') */
  endpointPath?: string;
  /** Path al reference WAV (10s de voz limpia) */
  refAudioPath: string;
  /** Lo que dice el reference audio (e.g. "Hola, soy Emma") — mejora precisión */
  refText: string;
  /** Override del fetch (tests / mocks) */
  fetchImpl?: typeof fetch;
}

export class F5TtsProvider implements TtsProvider {
  readonly name = 'f5-tts';
  private readonly baseUrl: string;
  private readonly endpointPath: string;
  private readonly refAudioPath: string;
  private readonly refText: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: F5TtsConfig) {
    if (!config.refAudioPath || config.refAudioPath.trim().length === 0) {
      throw new Error('F5TtsProvider: refAudioPath is required');
    }
    if (!config.refText || config.refText.trim().length === 0) {
      throw new Error('F5TtsProvider: refText is required');
    }
    this.baseUrl = (config.baseUrl ?? process.env.GV_SHORTS_F5TTS_URL ?? 'http://127.0.0.1:8000').replace(/\/+$/, '');
    this.endpointPath = config.endpointPath ?? '/infer';
    this.refAudioPath = config.refAudioPath;
    this.refText = config.refText;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async synthesize(input: { text: string; voice?: string; lang?: string }): Promise<TtsResult> {
    if (!input.text || input.text.trim().length === 0) {
      throw new Error('F5TtsProvider: empty text');
    }
    const refBytes = await fs.readFile(this.refAudioPath);
    const refFileName = this.refAudioPath.split(/[\\/]/).pop() ?? 'ref.wav';
    const form = new FormData();
    form.append('ref_audio', new Blob([refBytes]), refFileName);
    form.append('ref_text', this.refText);
    form.append('gen_text', input.text);

    const res = await this.fetchImpl(`${this.baseUrl}${this.endpointPath}`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`f5-tts HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
    const wavBytes = new Uint8Array(await res.arrayBuffer());
    const outPath = `${process.env.TMPDIR ?? os.tmpdir()}/f5-tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`;
    await fs.writeFile(outPath, wavBytes);
    return {
      wavPath: outPath,
      durationMs: 0,
      provider: this.name,
      voice: input.voice ?? 'cloned',
    };
  }
}