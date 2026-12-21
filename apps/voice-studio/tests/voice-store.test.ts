/**
 * apps/voice-studio/tests/voice-store.test.ts
 *
 * Tests funcionales del storage CRUD (filesystem-based, in temp dir).
 * Cubre: create, list, get, delete, update.
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('voice-store (filesystem CRUD)', () => {
  let dir: string;
  let prevEnv: string | undefined;

  beforeEach(async () => {
    dir = join(tmpdir(), `gv-vs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    await fs.mkdir(dir, { recursive: true });
    prevEnv = process.env.GV_VOICE_STUDIO_DIR;
    process.env.GV_VOICE_STUDIO_DIR = dir;
  });

  afterEach(async () => {
    if (prevEnv === undefined) delete process.env.GV_VOICE_STUDIO_DIR;
    else process.env.GV_VOICE_STUDIO_DIR = prevEnv;
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('createSample persiste ref.wav + index.json', async () => {
    const { createSample, listSamples } = await import('../server/voice-store');
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    const meta = await createSample({
      label: 'Emma',
      lang: 'es',
      engine: 'coqui-xtts',
      refBytes: wav,
      ownerId: 'team-gv',
    });
    expect(meta.id).toMatch(/^vs_/);
    expect(meta.label).toBe('Emma');
    expect(meta.engine).toBe('coqui-xtts');
    // fs file
    const stat = await fs.stat(meta.refPath);
    expect(stat.size).toBe(4);
    // index has the entry
    const list = await listSamples();
    expect(list.length).toBe(1);
    expect(list[0]!.id).toBe(meta.id);
  });

  it('createSample con F5-TTS exige refText', async () => {
    const { createSample } = await import('../server/voice-store');
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    await expect(
      createSample({
        label: 'x',
        lang: 'es',
        engine: 'f5-tts',
        refBytes: wav,
        ownerId: 'team-gv',
      }),
    ).rejects.toThrow(/F5-TTS requires refText/);
  });

  it('createSample con OpenVoice v2 exige toneBytes', async () => {
    const { createSample } = await import('../server/voice-store');
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    await expect(
      createSample({
        label: 'x',
        lang: 'es',
        engine: 'openvoice-v2',
        refBytes: wav,
        ownerId: 'team-gv',
      }),
    ).rejects.toThrow(/OpenVoice v2 requires toneBytes/);
  });

  it('createSample rechaza label vacío', async () => {
    const { createSample } = await import('../server/voice-store');
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    await expect(
      createSample({ label: '', lang: 'es', engine: 'coqui-xtts', refBytes: wav, ownerId: 'x' }),
    ).rejects.toThrow(/label is required/);
  });

  it('createSample rechaza refBytes vacío', async () => {
    const { createSample } = await import('../server/voice-store');
    await expect(
      createSample({
        label: 'x',
        lang: 'es',
        engine: 'coqui-xtts',
        refBytes: new Uint8Array(0),
        ownerId: 'x',
      }),
    ).rejects.toThrow(/refBytes is required/);
  });

  it('getSample + listSamples', async () => {
    const { createSample, getSample, listSamples } = await import('../server/voice-store');
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    const meta = await createSample({
      label: 'a',
      lang: 'es',
      engine: 'coqui-xtts',
      refBytes: wav,
      ownerId: 'x',
    });
    expect((await getSample(meta.id))?.label).toBe('a');
    expect((await getSample('nonexistent'))).toBeNull();
    expect((await listSamples()).length).toBe(1);
  });

  it('deleteSample borra files + index entry', async () => {
    const { createSample, deleteSample, listSamples, getSample } = await import('../server/voice-store');
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    const meta = await createSample({
      label: 'a',
      lang: 'es',
      engine: 'coqui-xtts',
      refBytes: wav,
      ownerId: 'x',
    });
    const ok = await deleteSample(meta.id);
    expect(ok).toBe(true);
    expect((await listSamples()).length).toBe(0);
    expect((await getSample(meta.id))).toBeNull();
    // el dir del sample ya no existe
    await expect(fs.stat(meta.refPath)).rejects.toThrow();
  });

  it('deleteSample con id inexistente retorna false (no throw)', async () => {
    const { deleteSample } = await import('../server/voice-store');
    expect(await deleteSample('nonexistent')).toBe(false);
  });

  it('updateSampleMeta patch de label/lang/refText', async () => {
    const { createSample, updateSampleMeta, getSample } = await import('../server/voice-store');
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    const meta = await createSample({
      label: 'old',
      lang: 'es',
      engine: 'coqui-xtts',
      refBytes: wav,
      ownerId: 'x',
    });
    const updated = await updateSampleMeta(meta.id, { label: 'new', lang: 'en' });
    expect(updated?.label).toBe('new');
    expect(updated?.lang).toBe('en');
    expect(updated?.engine).toBe('coqui-xtts'); // no cambia
    expect((await getSample(meta.id))?.label).toBe('new');
  });

  it('createSample con toneBytes persiste tone.pkl', async () => {
    const { createSample } = await import('../server/voice-store');
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    const pkl = new Uint8Array([0x80, 0x04, 0x95]);
    const meta = await createSample({
      label: 'a',
      lang: 'es',
      engine: 'openvoice-v2',
      refBytes: wav,
      toneBytes: pkl,
      ownerId: 'x',
    });
    expect(meta.tonePath).toBeDefined();
    const stat = await fs.stat(meta.tonePath!);
    expect(stat.size).toBe(3);
  });
});