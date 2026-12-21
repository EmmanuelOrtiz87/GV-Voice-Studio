/**
 * apps/voice-studio/server/voice-store.ts
 *
 * Storage CRUD para voice samples del stack GV.
 *
 * Storage layout (.runtime/voice-studio/):
 *   samples/
 *     <sample-id>/
 *       meta.json     { id, label, lang, engine, refPath, createdAt, ownerId }
 *       ref.wav       (10-30s de audio limpio — referencia de voz)
 *       tone.pkl      (opcional, solo OpenVoice v2 — precomputado)
 *   index.json        { samples: [meta-summary, ...] }  (cache para listar rápido)
 *
 * Por qué filesystem en vez de SQLite:
 *   - Los samples son archivos grandes (WAV ~5MB, .pkl ~50MB).
 *   - SQLite BLOB es válido pero fs es más simple para inspección/debug.
 *   - El .runtime/ ya está gitignored (mismo patrón que shorts).
 *
 * Anti-piracy:
 *   - Cada sample tiene `ownerId` (user/team del GV que lo subió).
 *   - Si el owner intenta usar un sample que NO es suyo en producción → warning.
 *   - BACKLOG: HMAC signature + verificación cross-account (no es trivial sin auth).
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export interface VoiceSampleMeta {
  id: string;
  label: string;
  lang: 'es' | 'en' | 'pt' | 'zh' | 'ja' | string;
  engine: 'coqui-xtts' | 'openvoice-v2' | 'f5-tts';
  /** Path absoluto al WAV de referencia (10-30s). */
  refPath: string;
  /** Path absoluto al .pkl precomputado (solo OpenVoice v2). */
  tonePath?: string;
  /** Texto del sample (lo que dice el WAV). */
  refText?: string;
  clipText?: string;
  naturalText?: string;
  expressiveText?: string;
  /** Id del owner (user/team del stack). BACKLOG: vincular con auth. */
  ownerId: string;
  createdAt: string;
  /** Tamaño en bytes (para UI). */
  sizeBytes?: number;
  /** Duración estimada del sample (ms). */
  durationMs?: number;
}

function getStoreRoot(): string {
  // Resolver en cada llamada — respeta env vars cambiadas por tests (beforeEach).
  return process.env.GV_VOICE_STUDIO_DIR ?? path.resolve(process.cwd(), '.runtime', 'voice-studio');
}
function getSamplesDir(): string {
  return path.join(getStoreRoot(), 'samples');
}
function getIndexFile(): string {
  return path.join(getStoreRoot(), 'index.json');
}

async function ensureDirs(): Promise<void> {
  await fs.mkdir(getSamplesDir(), { recursive: true });
}

async function readIndex(): Promise<VoiceSampleMeta[]> {
  try {
    const raw = await fs.readFile(getIndexFile(), 'utf8');
    return JSON.parse(raw) as VoiceSampleMeta[];
  } catch {
    return [];
  }
}

async function writeIndex(samples: VoiceSampleMeta[]): Promise<void> {
  await ensureDirs();
  await fs.writeFile(getIndexFile(), JSON.stringify(samples, null, 2), 'utf8');
}

export interface CreateSampleInput {
  label: string;
  lang: VoiceSampleMeta['lang'];
  engine: VoiceSampleMeta['engine'];
  /** WAV bytes del sample de referencia (10-30s). */
  refBytes: Uint8Array;
  /** Lo que dice el sample (usado por F5-TTS y para preview). */
  refText?: string;
  /** Tone color precomputado (solo OpenVoice v2). */
  toneBytes?: Uint8Array;
  ownerId: string;
}

export async function createSample(input: CreateSampleInput): Promise<VoiceSampleMeta> {
  if (!input.label || input.label.trim().length === 0) {
    throw new Error('voice-store: label is required');
  }
  if (input.refBytes.length === 0) {
    throw new Error('voice-store: refBytes is required');
  }
  if (input.engine === 'f5-tts' && (!input.refText || input.refText.trim().length === 0)) {
    throw new Error('voice-store: F5-TTS requires refText (transcription of the reference)');
  }
  if (input.engine === 'openvoice-v2' && !input.toneBytes) {
    throw new Error('voice-store: OpenVoice v2 requires toneBytes (.pkl precomputed)');
  }
  const id = `vs_${randomUUID().slice(0, 12)}`;
  const sampleDir = path.join(getSamplesDir(), id);
  await fs.mkdir(sampleDir, { recursive: true });
  const refPath = path.join(sampleDir, 'ref.wav');
  await fs.writeFile(refPath, input.refBytes);
  let tonePath: string | undefined;
  if (input.toneBytes) {
    tonePath = path.join(sampleDir, 'tone.pkl');
    await fs.writeFile(tonePath, input.toneBytes);
  }
  const meta: VoiceSampleMeta = {
    id,
    label: input.label.trim(),
    lang: input.lang,
    engine: input.engine,
    refPath,
    ...(tonePath ? { tonePath } : {}),
    ...(input.refText ? { refText: input.refText } : {}),
    ownerId: input.ownerId,
    createdAt: new Date().toISOString(),
    sizeBytes: input.refBytes.length + (input.toneBytes?.length ?? 0),
  };
  const index = await readIndex();
  index.push(meta);
  await writeIndex(index);
  return meta;
}

export async function listSamples(): Promise<VoiceSampleMeta[]> {
  return await readIndex();
}

export async function getSample(id: string): Promise<VoiceSampleMeta | null> {
  const index = await readIndex();
  return index.find((s) => s.id === id) ?? null;
}

export async function deleteSample(id: string): Promise<boolean> {
  const index = await readIndex();
  const idx = index.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  const meta = index[idx]!;
  // Borrar files del sample
  try {
    await fs.rm(path.dirname(meta.refPath), { recursive: true, force: true });
  } catch {
    // ignore — el directorio puede ya no existir
  }
  index.splice(idx, 1);
  await writeIndex(index);
  return true;
}

/** Update de métricas de audio tras editar el ref.wav (trim/normalize). */
export async function updateSampleAudioMeta(
  id: string,
  patch: Partial<Pick<VoiceSampleMeta, 'durationMs' | 'sizeBytes'>>,
): Promise<VoiceSampleMeta | null> {
  const index = await readIndex();
  const idx = index.findIndex((s) => s.id === id);
  if (idx < 0) return null;
  const current = index[idx]!;
  const updated: VoiceSampleMeta = {
    ...current,
    clipText: undefined,
    naturalText: undefined,
    expressiveText: undefined,
    ...(patch.durationMs !== undefined ? { durationMs: patch.durationMs } : {}),
    ...(patch.sizeBytes !== undefined ? { sizeBytes: patch.sizeBytes } : {}),
  };
  index[idx] = updated;
  await writeIndex(index);
  try {
    await fs.writeFile(
      path.join(path.dirname(current.refPath), 'meta.json'),
      JSON.stringify(updated, null, 2),
      'utf8',
    );
  } catch {
    // ignore
  }
  return updated;
}

/** No permite cambiar el motor ni sustituir el audio. */
export async function updateSampleMeta(
  id: string,
  patch: Partial<
    Pick<
      VoiceSampleMeta,
      'label' | 'lang' | 'refText' | 'clipText' | 'naturalText' | 'expressiveText'
    >
  >,
): Promise<VoiceSampleMeta | null> {
  const index = await readIndex();
  const idx = index.findIndex((s) => s.id === id);
  if (idx < 0) return null;
  const current = index[idx]!;
  const updated: VoiceSampleMeta = {
    ...current,
    ...(patch.label !== undefined ? { label: patch.label.trim() } : {}),
    ...(patch.lang !== undefined ? { lang: patch.lang } : {}),
    ...(patch.refText !== undefined ? { refText: patch.refText } : {}),
    ...(patch.expressiveText !== undefined ? { expressiveText: patch.expressiveText } : {}),
    ...(patch.naturalText !== undefined ? { naturalText: patch.naturalText } : {}),
    ...(patch.clipText !== undefined ? { clipText: patch.clipText } : {}),
  };
  index[idx] = updated;
  await writeIndex(index);
  // Actualizar meta.json in-place (consistente con el patrón)
  try {
    await fs.writeFile(
      path.join(path.dirname(current.refPath), 'meta.json'),
      JSON.stringify(updated, null, 2),
      'utf8',
    );
  } catch {
    // ignore
  }
  return updated;
}
