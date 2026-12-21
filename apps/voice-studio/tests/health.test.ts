import { describe, expect, it } from 'vitest';
import { probeEngine } from '../server/http.js';

describe('engine capability health', () => {
  it.each([200, 204, 401, 404, 500])(
    'only accepts successful service responses (%s)',
    async (status) => {
      const mock = (async () => new Response(null, { status })) as typeof fetch;
      expect(await probeEngine('http://engine.local', mock)).toBe(status < 300);
    },
  );
});
