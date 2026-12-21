import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createVoiceStudioHandler } from '../server/http.js';
import { createSample } from '../server/voice-store.js';

const local = globalThis.fetch.bind(globalThis);
const motor = vi.fn(async () => Response.json({ text: 'ensayo' }));
let base: string, dir: string, id: string, folder: string;
const handler = createVoiceStudioHandler();
const server = createServer(async (req, res) => {
  if (!(await handler(req, res))) res.writeHead(404).end();
});
const sample = () =>
  createSample({
    label: 'Demo',
    lang: 'es',
    engine: 'coqui-xtts',
    ownerId: 'local',
    refText: 'ejemplo',
    refBytes: Buffer.from('simulado'),
  });
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'gv-voice-'));
  vi.stubEnv('GV_VOICE_STUDIO_DIR', dir);
  vi.stubGlobal('fetch', motor);
  motor.mockClear();
  const meta = await sample();
  id = meta.id;
  folder = path.dirname(meta.refPath);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('missing port');
  base = 'http://127.0.0.1:' + address.port + '/api/voice-studio/';
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  server.close();
  await once(server, 'close');
  await rm(dir, { recursive: true, force: true });
});
const post = (route: string, body: object = {}, origin = 'http://localhost:5173') =>
  local(base + route, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const consent = () => 'samples/' + id + '/consent';
const transcribe = () => post('samples/' + id + '/transcribe');
const grant = () => ({
  action: 'grant',
  revision: 0,
  attested: true,
  evidence: 'CASE-2026-A',
  expiresAt: new Date(Date.now() + 60000).toISOString(),
});
async function blocked() {
  const payload = { sampleId: id, text: 'prueba' };
  for (const res of [
    await transcribe(),
    await post('clone', payload),
    await post('clone', { ...payload, mode: 'voicebox' }),
    await post('voicebox/bridge', payload),
  ])
    expect(res.status).toBe(403);
  expect(motor).not.toHaveBeenCalled();
}
it('bloquea sin constancia y no expone la referencia. Revocar corta el uso y evita reintentos viejos', async () => {
  await blocked();
  const g = grant();
  for (const body of [
    { ...g, attested: false },
    { ...g, evidence: ' ' },
    { ...g, expiresAt: '2020-01-01T00:00:00.000Z' },
  ])
    expect((await post(consent(), body)).status).toBe(400);
  expect((await post(consent(), g, 'https://example.invalid')).status).toBe(403);
  const response = await post(consent(), g);
  expect(response.status).toBe(200);
  expect(await response.text()).not.toContain(g.evidence);
  expect(await (await local(base + 'samples')).text()).not.toContain(g.evidence);
  expect((await transcribe()).status).toBe(200);
  expect(motor).toHaveBeenCalledTimes(1);
  motor.mockClear();
  const first = id;
  id = (await sample()).id;
  await blocked();
  id = first;
  expect((await post(consent(), { action: 'revoke', revision: 1 })).status).toBe(200);
  expect((await post(consent(), g)).status).toBe(409);
  await blocked();
});
it('vence sin reiniciar y un registro ilegible queda bloqueado', async () => {
  const g = grant();
  const responses = await Promise.all([post(consent(), g), post(consent(), g)]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(g.expiresAt));
  await blocked();
  clock.mockRestore();
  await writeFile(path.join(folder, '.consent', '1.json'), '{');
  await blocked();
  expect((await post(consent(), g)).status).toBe(409);
});
it('interrumpe el puente si revocan antes de enviar el audio', async () => {
  expect((await post(consent(), grant())).status).toBe(200);
  motor.mockImplementationOnce(async () => {
    await post(consent(), { action: 'revoke', revision: 1 });
    return Response.json([]);
  });
  const response = await post('voicebox/bridge', { sampleId: id });
  expect(response.status).toBe(403);
  expect(motor).toHaveBeenCalledTimes(1);
  expect((await post(consent(), { ...grant(), revision: 2 })).status).toBe(200);
  expect((await transcribe()).status).toBe(200);
});

it('impide enviar la muestra si el permiso vence mientras se consultan los perfiles', async () => {
  const g = grant();
  expect((await post(consent(), g)).status).toBe(200);
  motor.mockImplementationOnce(async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(g.expiresAt));
    return Response.json([]);
  });
  expect((await post('voicebox/bridge', { sampleId: id })).status).toBe(403);
  expect(motor).toHaveBeenCalledTimes(1);
  motor.mockClear();
  await blocked();
});

it('rechaza perfiles arbitrarios como voces de catálogo', async () => {
  motor.mockResolvedValueOnce(Response.json({ voices: [{ voice_id: 'af_bella' }] }));
  const res = await post('clone', {
    text: 'prueba',
    mode: 'voicebox',
    voiceboxEngine: 'kokoro',
    presetVoice: 'GV ' + id,
  });
  expect(res.status).toBe(400);
  expect(motor).toHaveBeenCalledTimes(1);
});
