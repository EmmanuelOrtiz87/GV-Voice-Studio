/**
 * apps/voice-studio/server/audio-editor.ts
 *
 * Editor de audio nativo para voice samples (ítem del roadmap: "trim,
 * normalize"). DSP pure TS — sin ffmpeg ni deps externas: reutiliza el parser
 * WAV PCM de gv-shorts-core (readPcmWav/writePcmWav), PCM16 solo (el recorder
 * nativo y los sidecars producen PCM16).
 *
 * Seguridad de Edición:
 *   - La PRIMERA vez que se edita un sample, el ref.wav original se respalda
 *     como original.wav en el mismo dir (recuperable vía /restore).
 *   - Ediciones sucesivas parten del estado actual (no destructivas acumuladas
 *     sobre el original).
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { readPcmWav, writePcmWav, estimateWavDurationMs } from '@gentle-vanguard/gv-shorts-core';

/** 0.95 de full-scale int16 — target estándar de normalize (evita clipping). */
const NORMALIZE_TARGET = Math.round(32767 * 0.95);

export interface AudioEditPlan {
  /** Recorte [startMs, endMs) sobre la duración actual. */
  trim?: { startMs: number; endMs: number };
  /** Peak-normalize a 0.95 FS. */
  normalize?: boolean;
}

export interface AudioEditResult {
  ok: boolean;
  error?: string;
  durationMs?: number;
  sizeBytes?: number;
}

/** Copia ref.wav → original.wav (una sola vez por sample). Devuelve true si respaldó. */
export async function backupOriginalIfNeeded(refPath: string): Promise<boolean> {
  const backup = path.join(path.dirname(refPath), 'original.wav');
  try {
    await fs.access(backup);
    return false; // ya existe
  } catch {
    await fs.copyFile(refPath, backup);
    return true;
  }
}

/** Restaura original.wav sobre ref.wav (si existe el backup). */
export async function restoreOriginal(refPath: string): Promise<boolean> {
  const backup = path.join(path.dirname(refPath), 'original.wav');
  try {
    await fs.access(backup);
  } catch {
    return false;
  }
  await fs.copyFile(backup, refPath);
  return true;
}

/**
 * Aplica un plan de edición (trim y/o normalize) sobre un WAV PCM16.
 * Função pura sobre archivos: srcPath se lee, dstPath se escribe (puede ser el mismo).
 */
export async function applyAudioEdit(srcPath: string, dstPath: string, plan: AudioEditPlan): Promise<AudioEditResult> {
  const hasTrim = plan.trim && Number.isFinite(plan.trim.startMs) && Number.isFinite(plan.trim.endMs);
  if (!plan.normalize && !hasTrim) {
    return { ok: false, error: 'plan vacío: falta trim o normalize' };
  }
  const wav = await readPcmWav(srcPath);
  if (!wav) {
    return { ok: false, error: 'ref.wav no es WAV PCM legible (solo PCM16/24/32)' };
  }
  if (wav.bitsPerSample !== 16) {
    return { ok: false, error: `solo PCM16 soportado (sample es PCM${wav.bitsPerSample})` };
  }
  const channels = wav.channels;
  const sampleRate = wav.sampleRate;
  let data = Buffer.from(wav.data); // copia mutable

  if (hasTrim && plan.trim) {
    const bytesPerFrame = channels * 2;
    const totalFrames = Math.floor(data.length / bytesPerFrame);
    const totalMs = Math.round((totalFrames / sampleRate) * 1000);
    const clampMs = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
    const startMs = clampMs(Math.floor(plan.trim.startMs), 0, totalMs);
    const endMs = clampMs(Math.ceil(plan.trim.endMs), startMs, totalMs);
    if (endMs - startMs < 100) {
      return { ok: false, error: 'trim deja < 100ms de audio' };
    }
    const startByte = Math.floor((startMs * sampleRate) / 1000) * bytesPerFrame;
    const endByte = Math.floor((endMs * sampleRate) / 1000) * bytesPerFrame;
    data = data.subarray(startByte, endByte);
  }

  if (plan.normalize) {
    const peak = peakAmplitude(data);
    if (peak > 0) {
      const gain = NORMALIZE_TARGET / peak;
      if (gain > 1.0001 || gain < 0.9999) {
        scaleAmplitude(data, gain);
      }
    }
  }

  await writePcmWav(dstPath, data, sampleRate, channels, 16);
  const durationMs = await estimateWavDurationMs(dstPath);
  const sizeBytes = (await fs.stat(dstPath)).size;
  return { ok: true, durationMs, sizeBytes };
}

/** Pico absoluto (int16) sobre PCM crudo. */
export function peakAmplitude(pcm: Buffer): number {
  let peak = 0;
  const n = Math.floor(pcm.length / 2);
  for (let i = 0; i < n; i++) {
    const v = Math.abs(pcm.readInt16LE(i * 2));
    if (v > peak) peak = v;
  }
  return peak;
}

/** Escala in-place con clamp int16. */
export function scaleAmplitude(pcm: Buffer, gain: number): void {
  const n = Math.floor(pcm.length / 2);
  for (let i = 0; i < n; i++) {
    const scaled = Math.round(pcm.readInt16LE(i * 2) * gain);
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, scaled)), i * 2);
  }
}
