/**
 * apps/voice-studio/tests/audio-editor.test.ts
 *
 * Tests del editor DSP nativo (trim / normalize / backup+restore).
 * Fixtures: WAV PCM16 mono generados en temp dir — sin deps externas.
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { writePcmWav } from '@gentle-vanguard/gv-shorts-core';
import { applyAudioEdit, peakAmplitude, backupOriginalIfNeeded, restoreOriginal } from '../server/audio-editor';

let dir: string;

beforeAll(async () => {
  dir = path.join(tmpdir(), `gv-vs-edit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

/** Clona un WAV con samples constantes en el temp dir. */
async function makeWav(name: string, frames: number, sampleRate: number, sample: number): Promise<string> {
  const pcm = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++) pcm.writeInt16LE(sample, i * 2);
  const p = path.join(dir, name);
  await writePcmWav(p, pcm, sampleRate, 1, 16);
  return p;
}

describe('audio-editor (DSP nativo)', () => {
  it('normalize escala al 0.95 FS vía un solo pass', async () => {
    const w = await makeWav('norm.wav', 1000, 8000, 10000); // pico 10000
    const out = await applyAudioEdit(w, w, { normalize: true });
    expect(out.ok).toBe(true);
    const data = await fs.readFile(w);
    // Pico esperado 0.95*32767 = 31129 (±1 por redondeo)
    expect(peakAmplitude(data)).toBeGreaterThanOrEqual(31128);
    expect(peakAmplitude(data)).toBeLessThanOrEqual(31130);
  });

  it('trim recorta a la ventana pedida y deja ≥ 100ms', async () => {
    // 2s a 8kHz con sample constante
    const w = await makeWav('trim.wav', 16000, 8000, 5000);
    const out = await applyAudioEdit(w, w, { trim: { startMs: 500, endMs: 1500 } });
    expect(out.ok).toBe(true);
    // 1000ms de audio → 8000 frames → 16000 bytes PCM + 44 header
    const stat = await fs.stat(w);
    expect(stat.size).toBe(16000 + 44);
    expect(out.durationMs).toBeGreaterThanOrEqual(990);
    expect(out.durationMs).toBeLessThanOrEqual(1010);
  });

  it('trim < 100ms de audio se rechaza (antifoolproof)', async () => {
    const w = await makeWav('tiny.wav', 8000, 8000, 1000);
    const out = await applyAudioEdit(w, w, { trim: { startMs: 0, endMs: 50 } });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/< 100ms/);
  });

  it('plan vacío se rechaza', async () => {
    const w = await makeWav('empty.wav', 1000, 8000, 100);
    const out = await applyAudioEdit(w, w, {});
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/plan vacío/);
  });

  it('WAV no PCM se rechaza con error claro', async () => {
    const bogus = path.join(dir, 'bogus.wav');
    await fs.writeFile(bogus, Buffer.from('no es un wav'));
    const out = await applyAudioEdit(bogus, bogus, { normalize: true });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/no es WAV PCM/);
  });

  it('backup + restore: 1era edición respalda, restore recupera los bytes', async () => {
    const w = await makeWav('br.wav', 1000, 8000, 777);
    const { readPcmWav } = await import('@gentle-vanguard/gv-shorts-core').then(
      (m) => m as typeof import('@gentle-vanguard/gv-shorts-core'),
    );
    const peakOf = async (p: string): Promise<number> => {
      const parsed = await readPcmWav(p);
      expect(parsed).toBeTruthy();
      return peakAmplitude(parsed!.data);
    };
    const copied = await backupOriginalIfNeeded(w);
    expect(copied).toBe(true);
    // 2da vez = ya existe, no copia
    expect(await backupOriginalIfNeeded(w)).toBe(false);
    // Destruir el ref (normalize amplifica)
    await applyAudioEdit(w, w, { normalize: true });
    expect(await peakOf(w)).toBeGreaterThan(1000);
    // Restore → sample original (777) vuelve
    expect(await restoreOriginal(w)).toBe(true);
    expect(await peakOf(w)).toBe(777);
    // restore sin backup → false (subdir aparte: el backup es por sample-dir)
    const sub = path.join(dir, 'other-sample');
    await fs.mkdir(sub, { recursive: true });
    const other = path.join(sub, 'nobackup.wav');
    const pcm = Buffer.alloc(500 * 2);
    for (let i = 0; i < 500; i++) pcm.writeInt16LE(111, i * 2);
    await writePcmWav(other, pcm, 8000, 1, 16);
    expect(await restoreOriginal(other)).toBe(false);
  });
});
