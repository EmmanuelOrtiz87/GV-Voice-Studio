/**
 * whisper-node no publica tipos — declaración mínima que matchea el uso de
 * packages/gv-shorts-core/src/providers/subtitles.ts. Shim local para que el
 * typecheck de voice-studio no falle al importar transitivamente el core.
 *
 * El shim canónico vive en apps/content-cms/src/whisper-node.d.ts; este es un
 * mirror (mismo binding) — si lo edita, sincronice los dos.
 */
declare module 'whisper-node' {
  export interface WhisperRunOptions {
    modelName: string;
    autoDownload?: boolean;
    language?: string;
    [key: string]: unknown;
  }
  export interface WhisperSegment {
    start: string;
    end: string;
    speech: string;
    [key: string]: unknown;
  }
  export function whisper(
    audioPath: string,
    options?: WhisperRunOptions,
  ): Promise<{ result: WhisperSegment[] }>;
}