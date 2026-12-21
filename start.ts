import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { existsSync } from 'node:fs';
import { startServer } from './apps/voice-studio/server/server.js';
process.chdir(import.meta.dirname);
if (!existsSync('apps/voice-studio/dist/index.html')) throw Error('Ejecutá npm run build primero.');
for (const port of [15176, 15177, 27494]) {
  await new Promise<void>((ok, fail) => {
    const check = createServer();
    check.once('error', fail);
    check.listen(port, '127.0.0.1', () => check.close(() => ok()));
  });
}
for (const key of Object.keys(process.env))
  if (key.startsWith('GV_SHORTS_') || key.startsWith('GV_VOICE_')) delete process.env[key];
process.env.GV_SHORTS_VOICEBOX_URL = 'http://127.0.0.1:27494';
process.env.GV_VOICE_STUDIO_DIR = resolve('.runtime/voice-studio');
const ui = await preview({ configFile: resolve('vite.config.ts') });
startServer({ port: 15177, managed: true });
ui.printUrls();
