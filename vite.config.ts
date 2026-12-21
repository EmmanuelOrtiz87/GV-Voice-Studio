import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
export default defineConfig({
  root: resolve(import.meta.dirname, 'apps/voice-studio'),
  plugins: [react()],
  define: { 'import.meta.env.VITE_VOICE_STUDIO_PORT': JSON.stringify('15177') },
  resolve: {
    alias: { '@gentle-vanguard/gv-shorts-core': resolve(import.meta.dirname, 'audio.ts') },
  },
  preview: { host: '127.0.0.1', port: 15176, strictPort: true },
});
