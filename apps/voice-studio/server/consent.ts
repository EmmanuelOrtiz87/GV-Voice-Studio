import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readJsonOrThrow } from '../../../src/core/json-io.js';
import type { VoiceSampleMeta } from './voice-store.js';

export interface Consent {
  status: 'missing' | 'active' | 'revoked' | 'expired' | 'invalid';
  revision: number;
  expiresAt?: string;
}

// Subdirectory outside the single-name file route. The record follows local sample deletion.
// A revision is created exclusively, so two confirmations cannot replace one another.
const folder = (meta: VoiceSampleMeta) => path.join(path.dirname(meta.refPath), '.consent');
const invalid: Consent = { status: 'invalid', revision: 0 };
function instant(value: unknown): number {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return NaN;
  return new Date(value).toISOString() === value ? Date.parse(value) : NaN;
}
function validGrant(data: Record<string, unknown>, now: number) {
  return (
    data.attested === true &&
    typeof data.evidence === 'string' &&
    /^[\p{L}\p{N}][\p{L}\p{N}_.:/-]{2,95}$/u.test(data.evidence) &&
    instant(data.expiresAt) > now
  );
}

export function consentOf(meta: VoiceSampleMeta): Consent {
  const dir = folder(meta);
  let revision: number;
  try {
    revision = readdirSync(dir).length;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT'
      ? { status: 'missing', revision: 0 }
      : invalid;
  }
  if (!revision) return { status: 'missing', revision: 0 };
  try {
    const last = readJsonOrThrow<Record<string, unknown>>(path.join(dir, revision + '.json'));
    const recorded = instant(last.recordedAt);
    if (
      last.sampleId !== meta.id ||
      last.createdAt !== meta.createdAt ||
      last.revision !== revision ||
      !Number.isFinite(recorded) ||
      recorded > Date.now()
    )
      return invalid;
    if (last.action === 'revoke') return { status: 'revoked', revision };
    if (last.action !== 'grant' || !validGrant(last, recorded)) return invalid;
    return {
      status: instant(last.expiresAt) > Date.now() ? 'active' : 'expired',
      expiresAt: String(last.expiresAt),
      revision,
    };
  } catch {
    return invalid;
  }
}

export function changeConsent(meta: VoiceSampleMeta, input: unknown): number {
  if (!input || typeof input !== 'object') return 400;
  const data = input as Record<string, unknown>;
  const previous = consentOf(meta);
  if (previous.status === 'invalid' || data.revision !== previous.revision) return 409;
  const now = Date.now();
  const { action } = data;
  if (action === 'grant') {
    if (!validGrant(data, now)) return 400;
  } else if (action !== 'revoke' || previous.status !== 'active') return 400;
  const revision = previous.revision + 1;
  const entry = {
    sampleId: meta.id,
    createdAt: meta.createdAt,
    revision,
    action,
    recordedAt: new Date(now).toISOString(),
    ...(action === 'grant'
      ? { attested: true, evidence: data.evidence, expiresAt: data.expiresAt }
      : {}),
  };
  try {
    const dir = folder(meta);
    if (!previous.revision) {
      try {
        mkdirSync(dir, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    writeFileSync(path.join(dir, revision + '.json'), JSON.stringify(entry), {
      flag: 'wx',
      mode: 0o600,
      flush: true,
    });
    return 200;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EEXIST' ? 409 : 500;
  }
}

export class ConsentRequired extends Error {}
export function authorizedFetch(meta: VoiceSampleMeta): typeof fetch {
  const initial = consentOf(meta);
  if (initial.status !== 'active') throw new ConsentRequired();
  return async (input, init) => {
    const check = () => {
      const state = consentOf(meta);
      if (state.status !== 'active' || state.revision !== initial.revision)
        throw new ConsentRequired();
    };
    check();
    const response = await fetch(input, init);
    check();
    return response;
  };
}
