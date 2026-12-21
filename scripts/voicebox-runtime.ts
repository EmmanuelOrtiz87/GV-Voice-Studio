import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { cpuLaunch } from './voicebox-cpu.js';
export async function startStudioBackend() {
  const cpu = await cpuLaunch();
  if (!cpu) {
    console.log('Para usar Qwen ejecutá npm run prepare:cpu y reiniciá el estudio.');
    return;
  }
  const data = resolve('.runtime/voicebox');
  const child = spawn(
    cpu.python,
    [
      '-E',
      '-s',
      '-m',
      'backend.server',
      '--host',
      '127.0.0.1',
      '--port',
      '27494',
      '--parent-pid',
      String(process.pid),
      '--data-dir',
      data,
    ],
    {
      cwd: cpu.cwd,
      windowsHide: true,
      stdio: 'inherit',
      env: {
        ...process.env,
        HF_HOME: resolve('.runtime/hf'),
        HF_HUB_CACHE: resolve('.runtime/hf/hub'),
        VOICEBOX_MODELS_DIR: resolve('.runtime/hf/hub'),
        HF_HUB_DISABLE_TELEMETRY: '1',
        GRADIO_ANALYTICS_ENABLED: 'False',
      },
    },
  );
  await new Promise<void>((ok, fail) => {
    child.once('spawn', ok);
    child.once('error', fail);
  });
  return child;
}
