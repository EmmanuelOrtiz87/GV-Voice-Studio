/**
 * apps/voice-studio/src/recorder.ts
 *
 * Grabador de voz nativo del navegador — MediaRecorder + encode WAV PCM16.
 * Cero dependencias. El resultado es un File listo para el POST multipart
 * existente de /api/voice-studio/samples (campo `ref`).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { captureLimit } from './reading';

interface RecorderState {
  recording: boolean;
  seconds: number;
  level: number; /* 0..1 para el medidor */
  error: string | null;
}

/* AudioBuffer (float32) → WAV PCM16 mono/stereo, sampleRate original. */
function audioBufferToWav(buffer: AudioBuffer): Blob {
  const numCh = Math.min(buffer.numberOfChannels, 2);
  const len = buffer.length;
  const sampleRate = buffer.sampleRate;
  const bytes = 44 + len * numCh * 2;
  const view = new DataView(new ArrayBuffer(bytes));
  const w = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  w(0, 'RIFF');
  view.setUint32(4, bytes - 8, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); /* PCM */
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  w(36, 'data');
  view.setUint32(40, len * numCh * 2, true);
  let off = 44;
  const chans: Float32Array[] = [];
  for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const s = Math.max(-1, Math.min(1, chans[c][i]));
      view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

export function useVoiceRecorder(maxSeconds = captureLimit): {
  state: RecorderState;
  start: (unprocessed?: boolean) => Promise<void>;
  stop: () => void;
  result: { file: File; url: string } | null;
  reset: () => void;
} {
  const [state, setState] = useState<RecorderState>({ recording: false, seconds: 0, level: 0, error: null });
  const [result, setResult] = useState<{ file: File; url: string } | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const limitRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const cleanup = useCallback(() => {
    if (limitRef.current) clearTimeout(limitRef.current);
    limitRef.current = null;
    recRef.current = null;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
    setState((s) => ({ ...s, recording: false, level: 0 }));
  }, []);

  useEffect(() => cleanup, [cleanup]);
  useEffect(() => () => {
    if (result) URL.revokeObjectURL(result.url);
  }, [result]);

  const start = useCallback(async (unprocessed = false): Promise<void> => {
    try {
      setResult(null);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: unprocessed
          ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
          : { echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;
      chunksRef.current = [];
      const rec = new MediaRecorder(stream);
      recRef.current = rec;
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        if (recRef.current !== rec) return;
        if (timerRef.current) clearInterval(timerRef.current);
        if (limitRef.current) clearTimeout(limitRef.current);
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        const ctx = ctxRef.current;
        try {
          if (!ctx) throw Error('AudioContext unavailable');
          const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
          if (recRef.current !== rec) return;
          const wav = audioBufferToWav(buffer);
          const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
          setResult({
            file: new File([wav], `voz-${stamp}.wav`, { type: 'audio/wav' }),
            url: URL.createObjectURL(wav),
          });
        } catch (err) {
          setState((s) => ({ ...s, error: (err as Error).message }));
        }
        cleanup();
      };
      rec.start();
      /* medidor de nivel */
      ctxRef.current = new AudioContext();
      const src = ctxRef.current.createMediaStreamSource(stream);
      const analyser = ctxRef.current.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = (): void => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length / 255;
        setState((s) => (s.recording ? { ...s, level: Math.min(1, avg * 2.2) } : s));
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
      setState({ recording: true, seconds: 0, level: 0, error: null });
      const started = performance.now();
      timerRef.current = setInterval(() => {
        const seconds = Math.min(maxSeconds, Math.floor((performance.now() - started) / 1000));
        setState((s) => ({ ...s, seconds }));
      }, 1000);
      limitRef.current = setTimeout(() => {
        if (rec.state !== 'recording') return;
        rec.stop();
        setState((s) => ({ ...s, seconds: maxSeconds }));
      }, maxSeconds * 1000);
    } catch (err) {
      setState({ recording: false, seconds: 0, level: 0, error: (err as Error).message });
      cleanup();
    }
  }, [cleanup, maxSeconds]);

  const stop = useCallback((): void => {
    recRef.current?.state === 'recording' && recRef.current.stop();
  }, []);

  const reset = useCallback((): void => {
    setResult(null);
    setState({ recording: false, seconds: 0, level: 0, error: null });
  }, []);

  return { state, start, stop, result, reset };
}
