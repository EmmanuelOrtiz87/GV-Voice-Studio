/**
 * @gentle-vanguard/gv-shorts-core/providers/wav-utils — helpers WAV compartidos.
 *
 * Extraído de providers/tts.ts para que todos los providers de audio midan
 * duración con el mismo parser (RIFF header), sin duplicar el código.
 */

import { promises as fs } from 'node:fs';

/** Estimate WAV duration from header. Returns 0 if cannot parse. */
export async function estimateWavDurationMs(wavPath: string): Promise<number> {
  try {
    const fd = await fs.open(wavPath, 'r');
    try {
      // RIFF header: 0-3 "RIFF", 4-7 size, 8-11 "WAVE", 12-15 "fmt ", 16-19 fmt size
      const buf = Buffer.alloc(44);
      await fd.read(buf, 0, 44, 0);
      const byteRate = buf.readUInt32LE(28);
      const dataSize = buf.readUInt32LE(40);
      if (byteRate > 0) return Math.round((dataSize / byteRate) * 1000);
      return 0;
    } finally {
      await fd.close();
    }
  } catch {
    return 0;
  }
}

// ─── PCM WAV parse/encode + crossfade concat (chunking de TTS) ──────────────

export interface ParsedWav {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  /** PCM data cruda (sin header). */
  data: Buffer;
}

/**
 * Parser minimalista de WAV PCM (16/24/32-bit). Devuelve null si no es PCM
 * soportado (el caller decide fallback: concatenación simple o error).
 */
export async function readPcmWav(wavPath: string): Promise<ParsedWav | null> {
  try {
    const buf = await fs.readFile(wavPath);
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
      return null;
    }
    // Recorrer chunks hasta fmt y data (WAV no garantiza header de 44 bytes exactos)
    let offset = 12;
    let sampleRate = 0;
    let channels = 0;
    let bitsPerSample = 0;
    let audioFormat = 1;
    let data: Buffer | null = null;
    while (offset + 8 <= buf.length) {
      const id = buf.toString('ascii', offset, offset + 4);
      const size = buf.readUInt32LE(offset + 4);
      if (id === 'fmt ') {
        audioFormat = buf.readUInt16LE(offset + 8);
        channels = buf.readUInt16LE(offset + 10);
        sampleRate = buf.readUInt32LE(offset + 12);
        bitsPerSample = buf.readUInt16LE(offset + 22);
      } else if (id === 'data') {
        data = buf.subarray(offset + 8, Math.min(offset + 8 + size, buf.length));
      }
      offset += 8 + size + (size % 2); // chunks alineados a 2 bytes
    }
    if (audioFormat !== 1 || !data || !sampleRate || !bitsPerSample) return null;
    return { sampleRate, channels: channels || 1, bitsPerSample, data };
  } catch {
    return null;
  }
}

/** Codifica PCM crudo a WAV (PCM 16/24/32-bit little-endian). */
export async function writePcmWav(
  outPath: string,
  data: Buffer,
  sampleRate: number,
  channels: number,
  bitsPerSample: number,
): Promise<void> {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  await fs.writeFile(outPath, Buffer.concat([header, data]));
}

/**
 * Concatena WAVs PCM16 con crossfade lineal en los solapes (patrón Voicebox
 * para TTS por chunks). Requiere mismo sampleRate/channels en todos.
 * Devuelve null si los formatos difieren (caller decide fallback).
 */
export async function concatWavWithCrossfade(
  wavPaths: string[],
  outPath: string,
  overlapMs = 50,
): Promise<{ outPath: string; durationMs: number } | null> {
  if (wavPaths.length === 0) return null;
  const parsed = await Promise.all(wavPaths.map((p) => readPcmWav(p)));
  if (parsed.some((p) => p === null || p.bitsPerSample !== 16)) return null;
  const wavs = parsed as NonNullable<(typeof parsed)[number]>[];
  const { sampleRate, channels } = wavs[0]!;
  if (wavs.some((w) => w.sampleRate !== sampleRate || w.channels !== channels)) return null;

  const bytesPerSample = 2 * channels;
  const overlapSamples = Math.floor((overlapMs * sampleRate) / 1000);
  const asSamples = (w: ParsedWav): Int16Array => {
    const n = Math.floor(w.data.length / bytesPerSample);
    const s = new Int16Array(n * channels);
    for (let i = 0; i < s.length; i++) s[i] = w.data.readInt16LE(i * 2);
    return s;
  };
  const clips = wavs.map(asSamples);
  const framesPerClip = clips.map((c) => Math.floor(c.length / channels));
  const totalSamples =
    framesPerClip.reduce((a, b) => a + b, 0) - overlapSamples * channels * (clips.length - 1);
  if (totalSamples <= 0) return null;
  const out = new Int16Array(totalSamples);

  let writePos = 0; // frame de escritura
  for (let c = 0; c < clips.length; c++) {
    const clip = clips[c]!;
    const frames = framesPerClip[c]!;
    for (let f = 0; f < frames; f++) {
      for (let ch = 0; ch < channels; ch++) {
        const src = clip[f * channels + ch]!;
        const outIdx = writePos * channels + ch;
        if (outIdx < 0 || outIdx >= out.length) continue;
        if (c > 0 && f < overlapSamples) {
          // fade-in de este clip + fade-out del tail del anterior ya escritos
          const t = f / overlapSamples;
          const prev = out[outIdx] ?? 0;
          out[outIdx] = Math.round(src * t + prev * (1 - t));
        } else {
          out[outIdx] = src;
        }
      }
      writePos++;
    }
    // Al terminar un clip (excepto el último), rebobinar writePos al punto de overlap
    if (c < clips.length - 1) writePos -= overlapSamples;
  }

  const pcm = Buffer.alloc(out.length * 2);
  for (let i = 0; i < out.length; i++) pcm.writeInt16LE(out[i]!, i * 2);
  await writePcmWav(outPath, pcm, sampleRate, channels, 16);
  const durationMs = Math.round((totalSamples / (sampleRate * channels)) * 1000);
  return { outPath, durationMs };
}
