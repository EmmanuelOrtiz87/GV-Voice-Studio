/** Opt-in, pinned Voicebox 0.6.0 CPU backend for Qwen and Whisper. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runSync } from '../src/core/run-command.js';

const revision = '7b570438da7565e849ec08b16a469339985eaf8c';
const sourceHash = 'd11c0a5be26031e81888c1b838c3fa6d4354d04eb7f031310d488b3c312255a1';
const backendHash = '90ade7a45418fd50ed59a89e948e4f2758a0ddd12423d24196da0c042f51e8e0';
const lockHash = 'f0cc9d0c1e615e9b0f2a5697e830ab07b701656da1e14008fce78491616eacf2';
const lock = join(import.meta.dirname, '../apps/voice-studio/voicebox-cpu.lock');
const home = join(import.meta.dirname, '../.runtime/voicebox-runtime/fast-060');
const python = join(home, 'env/Scripts/python.exe');
const marker = join(home, 'ready');
const archive = join(home, 'source.zip');
async function verifyCode() {
  const dir = join(home, 'backend');
  const hash = createHash('sha256');
  for (const file of (await readdir(dir, { recursive: true }))
    .filter((f) => f.endsWith('.py'))
    .sort()) {
    hash.update(file.replaceAll('\\', '/')).update(await readFile(join(dir, file)));
  }
  if (hash.digest('hex') !== backendHash) throw Error('Voicebox source verification failed');
}
function execute(bin: string, args: string[]) {
  const result = runSync(bin, args, { cwd: home, timeout: 900000 });
  if (result.status !== 0) throw Error(bin + ': ' + result.stderr);
}
export async function prepareCpu() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Windows x64 required');
  if (
    createHash('sha256')
      .update((await readFile(lock, 'utf8')).replaceAll('\r\n', '\n'))
      .digest('hex') !== lockHash
  )
    throw Error('Unexpected Voicebox CPU lock');
  await mkdir(home, { recursive: true });
  if (!existsSync(archive))
    execute('curl.exe', [
      '-fsSL',
      'https://codeload.github.com/jamiepine/voicebox/zip/' + revision,
      '-o',
      archive,
    ]);
  if (
    createHash('sha256')
      .update(await readFile(archive))
      .digest('hex') !== sourceHash
  )
    throw Error('Unexpected Voicebox archive');
  if (!existsSync(join(home, 'backend')))
    execute('tar.exe', [
      '-xf',
      archive,
      '--strip-components',
      '1',
      'voicebox-' + revision + '/backend',
    ]);
  await verifyCode();
  if (!existsSync(python))
    execute('uv', ['venv', '--no-python-downloads', '--python', '3.12', 'env']);
  execute('uv', [
    'pip',
    'install',
    '--python',
    python,
    '--require-hashes',
    '--only-binary',
    ':all:',
    '--index',
    'https://download.pytorch.org/whl/cpu',
    '--index-strategy',
    'unsafe-best-match',
    '-r',
    lock,
  ]);
  execute(python, ['-s', '-c', 'import torch, qwen_tts, backend.main']);
  await writeFile(marker, revision + ':' + lockHash);
}
export async function cpuLaunch() {
  if (process.env.GV_VOICE_ENGINE === 'exe' || !existsSync(marker)) return;
  if (!existsSync(python) || (await readFile(marker, 'utf8')) !== revision + ':' + lockHash)
    throw Error('Run prepare-cpu to verify Voicebox');
  await verifyCode();
  return { cwd: home, python };
}
