/** Bridge state-machine regressions. Native API responses are fixtures matching
 * Voicebox v0.6.0 OpenAPI; these tests never contact a server or run inference. */
import { describe, expect, it } from 'vitest';
import { bridgeProfileName, bridgeSampleToVoicebox } from '../server/voicebox.js';
import type { VoiceSampleMeta } from '../server/voice-store.js';

const spoken = 'Esta es la transcripción exacta de la referencia de prueba.';
const referenceBytes = new Uint8Array([82, 73, 70, 70]);
function metadata(refText?: string): VoiceSampleMeta {
  return {
    id: 'qa-bridge',
    label: 'QA nombre visible, no es lo dicho',
    lang: 'es',
    engine: 'coqui-xtts',
    refPath: 'fixture.wav',
    ownerId: 'qa',
    createdAt: '2026-11-22T00:00:00Z',
    ...(refText !== undefined ? { refText } : {}),
  };
}
function boundary(
  options: {
    existing?: boolean;
    ready?: boolean;
    failUploads?: number;
    referenceText?: string;
    failUpdate?: boolean;
  } = {},
) {
  let exists = options.existing ?? false;
  let samples = options.ready
    ? [
        {
          id: 'sample-1',
          profile_id: 'profile-1',
          audio_path: 'ref.wav',
          reference_text: options.referenceText ?? spoken,
        },
      ]
    : [];
  let failures = options.failUploads ?? 0;
  const uploads: string[] = [];
  const updates: string[] = [];
  let creates = 0;
  const profile = () => ({
    id: 'profile-1',
    name: bridgeProfileName('qa-bridge', referenceBytes),
    language: 'es',
    voice_type: 'cloned',
    sample_count: samples.length,
  });
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    const path = new URL(String(url)).pathname,
      method = init?.method ?? 'GET';
    if (path === '/profiles' && method === 'GET') return Response.json(exists ? [profile()] : []);
    if (path === '/profiles' && method === 'POST') {
      creates++;
      exists = true;
      return Response.json(profile());
    }
    if (path === '/profiles/profile-1' && method === 'GET') return Response.json(profile());
    if (path === '/profiles/profile-1/samples' && method === 'GET') return Response.json(samples);
    if (path === '/profiles/samples/sample-1' && method === 'PUT') {
      const body = JSON.parse(String(init?.body)) as { reference_text: string };
      updates.push(body.reference_text);
      if (options.failUpdate)
        return Response.json({ detail: 'QA transcript save failed' }, { status: 500 });
      samples[0]!.reference_text = body.reference_text;
      return Response.json(samples[0]);
    }
    if (path === '/profiles/profile-1/samples' && method === 'POST') {
      const form = init?.body as FormData;
      uploads.push(String(form.get('reference_text')));
      expect(form.get('file')).toBeInstanceOf(Blob);
      if (failures-- > 0)
        return Response.json({ detail: 'QA transient upload failure' }, { status: 500 });
      const sample = {
        id: 'sample-1',
        profile_id: 'profile-1',
        audio_path: 'ref.wav',
        reference_text: uploads.at(-1)!,
      };
      samples = [sample];
      return Response.json(sample);
    }
    throw Error(`Unexpected Voicebox call ${method} ${path}`);
  }) as typeof fetch;
  return {
    fetchImpl,
    readFile: async () => referenceBytes,
    uploads,
    updates,
    get creates() {
      return creates;
    },
  };
}

describe('Voicebox clone reference integrity and bridge recovery', () => {
  it('creates a fresh reference after audio edits instead of silently cloning stale audio', async () => {
    const api = boundary({ existing: true, ready: true });
    await bridgeSampleToVoicebox(metadata(spoken), {
      ...api,
      readFile: async () => new Uint8Array([82, 73, 70, 70, 1]),
    });
    expect(api.creates).toBe(1);
    expect(api.uploads).toEqual([spoken]);
  });
  it.each([undefined, '', '   '])(
    'rejects missing or blank transcript (%s) before creating a profile',
    async (refText) => {
      const api = boundary();
      await expect(bridgeSampleToVoicebox(metadata(refText), api)).rejects.toThrow(
        /transcri|reference.text|refText/i,
      );
      expect(api.creates).toBe(0);
      expect(api.uploads).toHaveLength(0);
    },
  );
  it('uploads the exact spoken transcript rather than the display label', async () => {
    const api = boundary();
    const out = await bridgeSampleToVoicebox(metadata(spoken), api);
    expect(out.profileId).toBe('profile-1');
    expect(api.uploads).toEqual([spoken]);
    expect(api.uploads).not.toContain(metadata(spoken).label);
  });
  it('completes an existing empty profile instead of reporting it ready', async () => {
    const api = boundary({ existing: true });
    const out = await bridgeSampleToVoicebox(metadata(spoken), api);
    expect(out.profileId).toBe('profile-1');
    expect(api.creates).toBe(0);
    expect(api.uploads).toEqual([spoken]);
  });
  it('recovers the partially created profile on retry after a failed sample upload', async () => {
    const api = boundary({ failUploads: 1 });
    await expect(bridgeSampleToVoicebox(metadata(spoken), api)).rejects.toThrow(
      /upload|500|transient/i,
    );
    await expect(bridgeSampleToVoicebox(metadata(spoken), api)).resolves.toMatchObject({
      profileId: 'profile-1',
    });
    expect(api.creates).toBe(1);
    expect(api.uploads).toEqual([spoken, spoken]);
  });
  it('reuses a ready profile without duplicating its reference sample', async () => {
    const api = boundary({ existing: true, ready: true });
    await expect(bridgeSampleToVoicebox(metadata(spoken), api)).resolves.toMatchObject({
      profileId: 'profile-1',
    });
    expect(api.creates).toBe(0);
    expect(api.uploads).toHaveLength(0);
    expect(api.updates).toHaveLength(0);
  });
  it('synchronizes corrected transcript on an existing reference without uploading duplicate audio', async () => {
    const api = boundary({
      existing: true,
      ready: true,
      referenceText: 'QA stale display label used as transcript',
    });
    await expect(bridgeSampleToVoicebox(metadata(spoken), api)).resolves.toMatchObject({
      profileId: 'profile-1',
    });
    expect(api.updates).toEqual([spoken]);
    expect(api.uploads).toHaveLength(0);
    expect(api.creates).toBe(0);
  });
  it('does not report readiness when saving a corrected transcript fails', async () => {
    const api = boundary({
      existing: true,
      ready: true,
      referenceText: 'QA stale transcript',
      failUpdate: true,
    });
    await expect(bridgeSampleToVoicebox(metadata(spoken), api)).rejects.toThrow(
      /500|transcri|reference|save/i,
    );
    expect(api.updates).toEqual([spoken]);
    expect(api.uploads).toHaveLength(0);
  });
});
