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
  it.each(['0.6B', '1.7B'] as const)(
    'preserves Qwen %s when the compatibility route exists',
    async (modelSize) => {
      let generated = false;
      const fetchImpl = (async (url: unknown, init?: RequestInit) => {
        const path = new URL(String(url)).pathname;
        expect(path).not.toBe('/v1/audio/speech');
        if (path === '/profiles')
          return Response.json([{ id: 'p1', name: 'GV sample', language: 'es' }]);
        expect(path).toBe('/generate/stream');
        const body = JSON.parse(String(init?.body));
        expect(body).toMatchObject({
          profile_id: 'p1',
          language: 'es',
          engine: 'qwen',
          model_size: modelSize,
        });
        generated = true;
        return new Response(new Uint8Array([1, 2, 3]));
      }) as typeof fetch;
      await voiceboxGenerate({
        voice: 'GV sample',
        text: 'Hola mundo',
        engine: 'qwen',
        modelSize,
        fetchImpl,
      });
      expect(generated).toBe(true);
    },
  );
});
