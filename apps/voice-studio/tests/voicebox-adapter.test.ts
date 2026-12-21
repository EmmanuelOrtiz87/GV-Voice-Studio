import { describe, it, expect } from 'vitest';
import { voiceboxUp, voiceboxGenerate } from '../server/voicebox.js';

describe('Voicebox native boundary', () => {
  it.each([401, 404, 500])('does not advertise HTTP %i as available', async (status) => {
    expect(await voiceboxUp((async () => new Response(null, { status })) as typeof fetch)).toBe(
      false,
    );
  });
  it('generates through a native profile instead of an absent OpenAI route', async () => {
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/v1/audio/speech'))
        return Response.json({ detail: 'Not Found' }, { status: 404 });
      if (u.endsWith('/profiles'))
        return Response.json([{ id: 'p1', name: 'GV sample', language: 'es' }]);
      expect(u.endsWith('/generate/stream')).toBe(true);
      expect(JSON.parse(String(init?.body))).toEqual({
        profile_id: 'p1',
        text: 'Hola mundo',
        language: 'es',
        engine: 'qwen',
      });
      return new Response(new Uint8Array([1, 2, 3]));
    }) as typeof fetch;
    const result = await voiceboxGenerate({
      voice: 'GV sample',
      text: 'Hola mundo',
      engine: 'qwen',
      fetchImpl,
    });
    expect(result.wavBytes).toEqual(new Uint8Array([1, 2, 3]));
  });
  it('propagates explicit Qwen 0.6B to native generation instead of silently defaulting to 1.7B', async () => {
    let generated = false;
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === '/v1/audio/speech')
        return Response.json({ detail: 'Not Found' }, { status: 404 });
      if (path === '/profiles')
        return Response.json([{ id: 'p1', name: 'GV sample', language: 'es' }]);
      expect(path).toBe('/generate/stream');
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        profile_id: 'p1',
        language: 'es',
        engine: 'qwen',
        model_size: '0.6B',
      });
      generated = true;
      return new Response(new Uint8Array([1, 2, 3]));
    }) as typeof fetch;
    await voiceboxGenerate({
      voice: 'GV sample',
      text: 'Hola mundo',
      engine: 'qwen',
      modelSize: '0.6B',
      fetchImpl,
    });
    expect(generated).toBe(true);
  });
});
