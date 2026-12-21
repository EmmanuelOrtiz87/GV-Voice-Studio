/**
 * apps/voice-studio/tests/generations.test.ts
 *
 * Tests del history store (filesystem, in temp dir).
 * Cubre: record (wav persistido + index.unshift), list, get wav path, delete.
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('generations (filesystem history)', () => {
  let dir: string;
  let prevEnv: string | undefined;

  beforeEach(async () => {
    dir = join(tmpdir(), `gv-vs-gen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    await fs.mkdir(dir, { recursive: true });
    prevEnv = process.env.GV_VOICE_STUDIO_DIR;
    process.env.GV_VOICE_STUDIO_DIR = dir;
  });

  afterEach(async () => {
    if (prevEnv === undefined) delete process.env.GV_VOICE_STUDIO_DIR;
    else process.env.GV_VOICE_STUDIO_DIR = prevEnv;
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('recordGeneration persiste wav + index (más nueva primero)', async () => {
    const mod = await import('../server/generations');
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    const g1 = await mod.recordGeneration({
      wavBytes: wav,
      text: 'primer audio',
      provider: 'voicebox',
      voice: 'af_bella',
      voiceboxEngine: 'kokoro',
    });
    expect(g1.id).toMatch(/^gen_/);
    expect(g1.provider).toBe('voicebox');
    expect(g1.sampleId).toBeNull();
    // wav existe en .runtime/voice-studio/generations/<id>.wav
    const wavPath = await mod.getGenerationWavPath(g1.id);
    const stat = await fs.stat(wavPath);
    expect(stat.size).toBe(4);
    // segundo registro → index con más nuevas primero
    const g2 = await mod.recordGeneration({
      wavBytes: wav,
      text: 'segundo audio',
      provider: 'coqui-xtts',
      voice: 'cloned',
      sampleId: 'vs_abc',
      sampleLabel: 'Emma',
    });
    const list = await mod.listGenerations();
    expect(list.length).toBe(2);
    expect(list[0]!.id).toBe(g2.id);
    expect(list[1]!.id).toBe(g1.id);
    expect(g2.sampleLabel).toBe('Emma');
  });

  it('preserva el tamaño de Qwen para comparar generaciones locales', async () => {
    const mod = await import('../server/generations');
    await mod.recordGeneration({
      wavBytes: new Uint8Array([82, 73, 70, 70]),
      text: 'QA',
      provider: 'voicebox',
      voice: 'QA',
      voiceboxEngine: 'qwen',
      modelSize: '1.7B',
    });
    expect((await mod.listGenerations())[0]?.modelSize).toBe('1.7B');
  });

  it('getGenerationWavPath falla si no existe el wav', async () => {
    const mod = await import('../server/generations');
    await expect(mod.getGenerationWavPath('gen_nope')).rejects.toThrow();
  });

  it('deleteGeneration borra wav + entrada', async () => {
    const mod = await import('../server/generations');
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    const gen = await mod.recordGeneration({
      wavBytes: wav,
      text: 'audio a borrar',
      provider: 'edge',
      voice: 'es-AR-TomasNeural',
    });
    const removed = await mod.deleteGeneration(gen.id);
    expect(removed).toBe(true);
    expect(await mod.listGenerations()).toHaveLength(0);
    await expect(mod.getGenerationWavPath(gen.id)).rejects.toThrow();
    expect(await mod.deleteGeneration('gen_nope')).toBe(false);
  });
});
