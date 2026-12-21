import { it, expect } from 'vitest';
import { createServer } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVoiceStudioHandler } from '../server/http';

it('preserves UTF-8 labels and transcripts through actual multipart HTTP upload', async () => {
  const previous = process.env.GV_VOICE_STUDIO_DIR;
  process.env.GV_VOICE_STUDIO_DIR = await mkdtemp(join(tmpdir(), 'gv-voice-unicode-'));
  const handler = createVoiceStudioHandler();
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing test address');
    const fd = new FormData();
    fd.set('label', 'Mi voz — narración ñ');
    fd.set('engine', 'f5-tts');
    fd.set('ownerId', 'qa-local');
    fd.set('refText', 'La tecnología acompaña a las personas.');
    fd.set('ref', new Blob([new Uint8Array([82, 73, 70, 70])]), 'ref.wav');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/voice-studio/samples`, {
      method: 'POST',
      body: fd,
    });
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result.sample.label).toBe('Mi voz — narración ñ');
    expect(result.sample.refText).toBe('La tecnología acompaña a las personas.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (previous === undefined) delete process.env.GV_VOICE_STUDIO_DIR;
    else process.env.GV_VOICE_STUDIO_DIR = previous;
  }
});
