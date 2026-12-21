import { spawnSync } from 'node:child_process';
export function runSync(
  exe: string,
  args: string[],
  opts: { timeout?: number; cwd?: string } = {},
) {
  return spawnSync(exe, args, { ...opts, encoding: 'utf8', windowsHide: true, shell: false });
}
