/**
 * apps/voice-studio/server/server.ts
 *
 * HTTP server entry del Voice Studio nativo del stack GV.
 *
 * Levanta un node:http nativo con el handler de /api/voice-studio/*.
 * Default: 127.0.0.1:5177. Override con PORT env.
 *
 * Es standalone del content-cms — corre como proceso separado y se integra
 * vía HTTP (cross-origin) o via embedding (iframe en shorts-panel).
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createVoiceStudioHandler } from './http.js';
import { startStudioBackend } from '../../../scripts/voicebox-runtime.js';
import { runSync } from '../../../src/core/run-command.js';

const PORT = Number(process.env.PORT ?? 5177);

function json(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('content-length', String(Buffer.byteLength(body)));
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function startServer(opts: { port?: number; managed?: boolean } = {}): void {
  const handler = createVoiceStudioHandler();
  const server = createServer(async (req, res) => {
    // Recordings and consent are local. An arbitrary website must not read or edit them.
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin)) {
      json(res, 403, { error: 'Voice Studio solo admite orígenes locales.' });
      return;
    }
    if (origin) res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type');
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    try {
      const handled = await handler(req, res);
      if (!handled) {
        json(res, 404, { error: 'endpoint no encontrado' });
      }
    } catch (err) {
      console.error('[voice-studio] unhandled', err);
      if (!res.headersSent) json(res, 500, { error: (err as Error).message });
      else res.destroy();
    }
  });
  const port = opts.port ?? PORT;
  let backend: Awaited<ReturnType<typeof startStudioBackend>>;
  server.listen(port, '127.0.0.1', () => {
    console.log(`[voice-studio] REST en http://127.0.0.1:${port}`);
    if (opts.managed ?? port === 5177) void startStudioBackend().then((child) => { backend = child; })
      .catch((err: unknown) => console.error('[voice-studio] Voicebox', err));
  });
  const stop = (): void => {
    server.close();
    if (backend?.pid && backend.exitCode === null && backend.signalCode === null) {
      runSync('taskkill', ['/PID', String(backend.pid), '/T', '/F'], { timeout: 10000 });
    }
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`) {
  startServer();
}

export { json, readBody };
