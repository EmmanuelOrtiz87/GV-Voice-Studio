/**
 * apps/voice-studio/server/generations.ts
 *
 * History de generaciones del Voice Studio (ítem del roadmap: "lista de
 * generaciones previas"). Mismo patrón filesystem que voice-store.ts:
 *
 *   .runtime/voice-studio/generations/
 *     index.json      { generations: [gen, ...] }  (más nueva primero)
 *     <gen-id>.wav    (audio resultado, copiado al guardar)
 *
 * Cada generación registra: texto, lang, provider/engine, sampleId (si clonado),
 * voz usada y duración. El wav se COPIA desde el tmp del provider para que
 * sobreviva sesiones (os.tmpdir se limpia).
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export interface GenerationMeta {
  id: string;
  /** Sample clonado (null cuando es voz preset de Voicebox). */
  sampleId: string | null;
  sampleLabel?: string;
  text: string;
  lang?: string;
  /** Provider que generó (coqui-xtts, openvoice-v2, f5-tts, voicebox, edge...). */
  provider: string;
  /** Engine Voicebox específico usado (kokoro, chatterbox, qwen...). Opcional. */
  voiceboxEngine?: string;
  modelSize?: '0.6B' | '1.7B';
  /** Voz/instrucciones de delivery (solo Voicebox/OpenAI-compat). */
  instructions?: string;
  voice: string;
  durationMs?: number;
  createdAt: string;
  sizeBytes: number;
}

function getStoreRoot(): string {
  return process.env.GV_VOICE_STUDIO_DIR
    ? path.join(process.env.GV_VOICE_STUDIO_DIR, 'generations')
    : path.resolve(process.cwd(), '.runtime', 'voice-studio', 'generations');
}

function getIndexFile(): string {
  return path.join(getStoreRoot(), 'index.json');
}

async function readIndex(): Promise<GenerationMeta[]> {
  try {
    const raw = await fs.readFile(getIndexFile(), 'utf8');
    return JSON.parse(raw) as GenerationMeta[];
  } catch {
    return [];
  }
}

async function writeIndex(gens: GenerationMeta[]): Promise<void> {
  await fs.mkdir(getStoreRoot(), { recursive: true });
  await fs.writeFile(getIndexFile(), JSON.stringify(gens, null, 2), 'utf8');
}

export async function recordGeneration(input: {
  wavBytes: Uint8Array;
  text: string;
  provider: string;
  voice: string;
  sampleId?: string;
  sampleLabel?: string;
  lang?: string;
  voiceboxEngine?: string;
  modelSize?: '0.6B' | '1.7B';
  instructions?: string;
  durationMs?: number;
}): Promise<GenerationMeta> {
  const id = `gen_${randomUUID().slice(0, 12)}`;
  await fs.mkdir(getStoreRoot(), { recursive: true });
  const wavPath = path.join(getStoreRoot(), `${id}.wav`);
  await fs.writeFile(wavPath, input.wavBytes);
  const meta: GenerationMeta = {
    id,
    sampleId: input.sampleId ?? null,
    ...(input.sampleLabel ? { sampleLabel: input.sampleLabel } : {}),
    text: input.text,
    ...(input.lang ? { lang: input.lang } : {}),
    provider: input.provider,
    ...(input.voiceboxEngine ? { voiceboxEngine: input.voiceboxEngine } : {}),
    ...(input.modelSize ? { modelSize: input.modelSize } : {}),
    ...(input.instructions ? { instructions: input.instructions } : {}),
    voice: input.voice,
    ...(input.durationMs ? { durationMs: input.durationMs } : {}),
    createdAt: new Date().toISOString(),
    sizeBytes: input.wavBytes.length,
  };
  const index = await readIndex();
  index.unshift(meta);
  await writeIndex(index);
  return meta;
}

export async function listGenerations(): Promise<GenerationMeta[]> {
  return await readIndex();
}

export async function getGeneration(id: string): Promise<GenerationMeta | null> {
  const index = await readIndex();
  return index.find((g) => g.id === id) ?? null;
}

/** Path del wav de una generación (para servirlo por HTTP). */
export async function getGenerationWavPath(id: string): Promise<string> {
  const wavPath = path.join(getStoreRoot(), `${id}.wav`);
  await fs.access(wavPath);
  return wavPath;
}

export async function deleteGeneration(id: string): Promise<boolean> {
  const index = await readIndex();
  const idx = index.findIndex((g) => g.id === id);
  if (idx < 0) return false;
  try {
    await fs.rm(path.join(getStoreRoot(), `${id}.wav`), { force: true });
  } catch {
    // ignore
  }
  index.splice(idx, 1);
  await writeIndex(index);
  return true;
}
