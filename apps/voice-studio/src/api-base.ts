/// <reference types="vite/client" />
// The UI can follow a non-default server port without changing the loopback host.
export function apiBase(raw: string | undefined): string {
  const port = Number(raw ?? 5177);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid VITE_VOICE_STUDIO_PORT');
  }
  return 'http://127.0.0.1:' + port;
}

export const API = apiBase(import.meta.env.VITE_VOICE_STUDIO_PORT);
