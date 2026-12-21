/**
 * apps/voice-studio/src/clone-panel.tsx
 *
 * Text → cloned wav. Dos motores:
 *   - Sample engine: el engine del sample (Coqui XTTS / OpenVoice v2 / F5-TTS).
 *   - Voicebox: sidecar MIT opcional (:17493) — voz preset (Kokoro/Qwen) o
 *     cross-engine cloning (el ref.wav del sample se publica como voice profile).
 * Devuelve audio generado + provider que respondió, y lista el history.
 */
import { useCallback, useEffect, useState } from 'react';
import { AudioLines, Play } from 'lucide-react';
import { useT } from './i18n';

import { API } from './api-base';
import { validSampleList } from './sample-list';

import { allowed, ConsentNotice, useExpiry, type SampleConsent } from './consent';

interface SampleMeta extends SampleConsent {
  id: string;
  label: string;
  engine: 'coqui-xtts' | 'openvoice-v2' | 'f5-tts';
  lang: string;
  refFilename: string;
  refText?: string | null;
  clipText?: string | null;
  naturalText?: string | null;
  expressiveText?: string | null;
  durationMs?: number | null;
}

interface CloneResult {
  ok: boolean;
  wavPath?: string;
  provider: string;
  voice: string;
  engine?: string;
  generationId?: string;
}

interface GenerationMeta {
  id: string;
  sampleId: string | null;
  sampleLabel?: string;
  text: string;
  provider: string;
  voiceboxEngine?: string;
  modelSize?: string;
  voice: string;
  createdAt: string;
}

interface PresetVoice {
  voice_id: string;
  name: string;
  gender: string;
  language: string;
}

const VOICEBOX_ENGINES = ['kokoro', 'qwen_custom_voice', 'chatterbox', 'chatterbox_turbo', 'qwen', 'luxtts', 'tada'] as const;

class ReadHttpError extends Error {}

async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API}${path}`, { signal });
  if (!res.ok) throw new ReadHttpError(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

export default function ClonePanel({ selectedSampleId, sampleRevision, selectionRequest, useQwen }: { selectedSampleId: string; sampleRevision: number; selectionRequest: number; useQwen: boolean }): import('react').ReactElement {
  const { t } = useT();
  const [samples, setSamples] = useState<SampleMeta[]>([]);
  const [sampleState, setSampleState] = useState<'loading' | 'ready' | 'samplesInvalid' | 'samplesFailed'>('loading');
  const [sampleDetail, setSampleDetail] = useState('');
  useExpiry(samples);
  const [engines, setEngines] = useState<Record<string, boolean> | null>(null);
  const [localBackend, setLocalBackend] = useState(false);
  const [sampleId, setSampleId] = useState<string>('');
  const [manualMode, setMode] = useState<'sample-engine' | 'voicebox' | null>(null);
  const [vbEngine, setVbEngine] = useState<string>('qwen');
  const [modelSize, setModelSize] = useState(() => {
    try { return localStorage.getItem('gv-voice-qwen-size') === '1.7B' ? '1.7B' : '0.6B'; }
    catch { return '0.6B'; }
  });
  const [models, setModels] = useState<Array<{ model_name: string; downloaded: boolean; downloading: boolean }> | null>(null);
  const [referenceText, setReferenceText] = useState('');
  const [referenceBusy, setReferenceBusy] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [catalog, setCatalog] = useState<{ engine: string; voices: PresetVoice[] } | null>(null);
  const presets = catalog?.engine === vbEngine ? catalog.voices : [];
  const [presetVoice, setPresetVoice] = useState<string>('');
  const [instructions, setInstructions] = useState<string>('');
  const [text, setText] = useState<string>('Hola, esta es una prueba de clonación con mi voz.');
  const [lang, setLang] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CloneResult | null>(null);
  const [history, setHistory] = useState<GenerationMeta[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [readingHistory, setReadingHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const selectedSample = samples.find((s) => s.id === sampleId);
  const fallback = localBackend && selectedSample && engines?.[selectedSample.engine] === false &&
    engines.voicebox && models?.some((m) => m.model_name.startsWith('qwen-tts-') && m.downloaded && !m.downloading);
  const mode = manualMode ?? (fallback ? 'voicebox' : 'sample-engine');
  const shortened = (selectedSample?.durationMs ?? 0) > 30_000;
  const [choice, setChoice] = useState({ id: '', mode: 'first' });
  const reference = shortened && choice.id === sampleId ? choice.mode : 'first';
  const field = reference === 'expressive' ? 'expressiveText' : reference === 'natural' ? 'naturalText' : shortened ? 'clipText' : 'refText';
  const savedReference = selectedSample?.[field];
  useEffect(() => { setReferenceText(savedReference ?? ''); }, [selectedSample?.id, savedReference, field]);
  useEffect(() => {
    if (!selectedSampleId) return;
    setSampleId(selectedSampleId);
    setMode(useQwen ? 'voicebox' : null);
    if (useQwen) {
      setVbEngine('qwen');
      setModelSize('0.6B');
      setPresetVoice('');
    }
  }, [selectedSampleId, selectionRequest, useQwen]);
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const refreshSamples = useCallback(async () => {
    try {
      const out = await apiGet<{ samples: SampleMeta[] }>('/api/voice-studio/samples', AbortSignal.timeout(8000));
      if (!validSampleList(out?.samples)) {
        setSamples([]);
        setSampleId('');
        setSampleState('samplesInvalid');
        return;
      }
      setSamples(out.samples);
      setSampleState('ready');
      setSampleId((current) => out.samples.some((s) => s.id === current) ? current : out.samples[0]?.id ?? '');
    } catch (err) {
      setSamples([]);
      setSampleId('');
      setSampleDetail(err instanceof ReadHttpError ? err.message : '');
      setSampleState('samplesFailed');
    }
  }, []);

  const refreshEngines = useCallback(() => {
    // health (engine availability) — no bloquea el render
    apiGet<{ engines: Record<string, boolean> }>('/api/voice-studio/health')
      .then((h) => setEngines(h.engines))
      .catch(() => setEngines(null));
    apiGet<{ models: typeof models; baseUrl: string }>('/api/voice-studio/voicebox/status')
      .then((status) => {
        setLocalBackend(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(status.baseUrl).hostname));
        setModels(status.models ?? null);
      }).catch(() => { setModels(null); setLocalBackend(false); });
  }, []);

  const refresh = useCallback(async () => {
    await refreshSamples();
    refreshEngines();
  }, [refreshSamples, refreshEngines]);
  // The verified Windows backend may still be unpacking when the UI first opens.
  const waitingForEngine = engines?.voicebox === false || (engines?.voicebox === true && models === null);
  useEffect(() => {
    if (!waitingForEngine) return;
    const poll = window.setInterval(refreshEngines, 5000);
    const limit = window.setTimeout(() => window.clearInterval(poll), 120000);
    return () => { window.clearInterval(poll); window.clearTimeout(limit); };
  }, [waitingForEngine, refreshEngines]);

  const refreshHistory = useCallback(async () => {
    setReadingHistory(true);
    try {
      const out = await apiGet<{ generations: GenerationMeta[] }>(
        '/api/voice-studio/generations', AbortSignal.timeout(8000),
      );
      if (!Array.isArray(out.generations) || !out.generations.every((row) =>
        row && typeof row.id === 'string' && typeof row.text === 'string' &&
        typeof row.provider === 'string' &&
        (row.voiceboxEngine == null || typeof row.voiceboxEngine === 'string')
      )) throw new Error('Invalid generation history');
      setHistory(out.generations.slice(0, 10));
      setHistoryError(null);
    } catch (err) {
      setHistoryError(err instanceof ReadHttpError ? err.message : '');
    } finally {
      setReadingHistory(false);
    }
  }, []);

  // Cargar voces preset cuando el motor voicebox + engine cambian
  useEffect(() => {
    setPresetVoice('');
    setCatalog(null);
    if (mode !== 'voicebox' || !['kokoro', 'qwen_custom_voice'].includes(vbEngine)) return;
    let alive = true;
    apiGet<{ voices: PresetVoice[] }>(`/api/voice-studio/voicebox/presets?engine=${vbEngine}`)
      .then((out) => {
        if (!alive) return;
        setCatalog({ engine: vbEngine, voices: out.voices });
      })
      .catch(() => {
        if (alive) setCatalog(null);
      });
    return () => { alive = false; };
  }, [mode, vbEngine]);

  useEffect(() => {
    void refresh();
    void refreshHistory();
  }, [refresh, refreshHistory, sampleRevision]);

  const needsConsent = Boolean(sampleId) && (mode === 'sample-engine' || !presetVoice) && !allowed(selectedSample);
  async function onClone(): Promise<void> {
    if (needsConsent || text.trim().length < 5) return;
    if (mode === 'sample-engine' && !sampleId) return;
    if (mode === 'voicebox' && !sampleId && !presetVoice) return;
    setBusy(true);
    setElapsed(0);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(`${API}/api/voice-studio/clone`, {
        method: 'POST',
        signal: AbortSignal.timeout(600_000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode,
          ...(sampleId && !(mode === 'voicebox' && presetVoice) ? { sampleId } : {}),
          text,
          ...(reference !== 'first' && mode === 'voicebox' && !presetVoice ? { reference } : {}),
          ...(lang ? { lang } : {}),
          ...(mode === 'voicebox' && presetVoice ? { presetVoice } : {}),
          ...(mode === 'voicebox' ? { voiceboxEngine: vbEngine } : {}),
          ...(mode === 'voicebox' && vbEngine === 'qwen' ? { modelSize } : {}),
          ...(mode === 'voicebox' && vbEngine === 'qwen_custom_voice' && instructions.trim() ? { instructions } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<CloneResult> & { error?: string };
      if (res.status === 403) void refresh();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setResult(data as CloneResult);
      void refreshHistory();
    } catch (err) {
      setError((err as Error).name === 'TimeoutError' ? t.generationTimeout : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function editReference(transcribe: boolean): Promise<void> {
    if (transcribe && needsConsent) return;
    setReferenceBusy(true);
    setError(null);
    try {
      const response = await fetch(`${API}/api/voice-studio/samples/${sampleId}${transcribe ? (reference === 'first' ? '/transcribe' : '/transcribe?reference=' + reference) : ''}`, {
        method: transcribe ? 'POST' : 'PATCH',
        headers: { 'content-type': 'application/json' },
        ...(!transcribe ? { body: JSON.stringify({ [field]: referenceText.trim() }) } : {}),
      });
      const data = await response.json() as { error?: string; text?: string };
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
      if (transcribe) setReferenceText(data.text ?? '');
      else await refresh();
    } catch (err) { setError((err as Error).message); }
    finally { setReferenceBusy(false); }
  }
  const presetOnly = vbEngine === 'kokoro' || vbEngine === 'qwen_custom_voice';
  const referenceMissing = mode === 'voicebox' && !presetVoice && !presetOnly &&
    (!savedReference?.trim() || referenceText.trim() !== savedReference.trim());
  const modelName = ({ kokoro: 'kokoro', qwen: `qwen-tts-${modelSize}`, qwen_custom_voice: 'qwen-custom-voice-1.7B',
    chatterbox: 'chatterbox-tts', chatterbox_turbo: 'chatterbox-turbo', luxtts: 'luxtts', tada: 'tada-3b-ml' } as Record<string, string>)[vbEngine];
  const modelUnavailable = mode === 'voicebox' && models !== null && !models.some((m) => m.model_name === modelName && m.downloaded && !m.downloading);
  const downloading = models?.some((m) => m.downloading) ?? false;
  useEffect(() => {
    if (mode !== 'voicebox' || !downloading) return;
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(timer);
  }, [mode, downloading, refresh]);
  async function downloadModel(): Promise<void> {
    setDownloadBusy(true);
    setError(null);
    try {
      const response = await fetch(`${API}/api/voice-studio/voicebox/models/download`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ modelName }), signal: AbortSignal.timeout(20_000),
      });
      const out = await response.json() as { error?: string };
      if (!response.ok) throw new Error(out.error ?? `HTTP ${response.status}`);
      await refresh();
    } catch (err) { setError((err as Error).message); }
    finally { setDownloadBusy(false); }
  }
  const unsupportedLanguage = mode === 'voicebox' && ['chatterbox_turbo', 'luxtts'].includes(vbEngine) && (lang || selectedSample?.lang || 'es') !== 'en';
  const sampleEngineDown =
    mode === 'sample-engine' && selectedSample !== undefined && engines !== null && engines[selectedSample.engine] === false;

  const audioSrc = result?.generationId
    ? `${API}/api/voice-studio/generations/${result.generationId}/wav`
    : null;

  return (
    <div className="vs-panel">
      <h2 style={{ marginTop: 0 }}>{t.tabClone}</h2>
      {(sampleState === 'samplesFailed' || sampleState === 'samplesInvalid') && (
        <div className="gv-notice" role="alert">
          {t[sampleState]} {sampleState === 'samplesFailed' && sampleDetail}{' '}
          <button type="button" className="vs-btn" onClick={() => { setSampleState('loading'); void refreshSamples(); }}>
            {t.retryRead}
          </button>
        </div>
      )}
      <button type="button" className="vs-btn" onClick={() => { setError(null); void refresh(); void refreshHistory(); }}>{t.refresh}</button>

      <div className="vs-field" role="group" aria-label={t.engineLabel}>
        <label htmlFor="vs-mode">{t.engineLabel}</label>
        <select
          id="vs-mode"
          value={mode}
          onChange={(e) => setMode(e.target.value as 'sample-engine' | 'voicebox')}
        >
          <option value="sample-engine">{t.engineSample}</option>
          <option value="voicebox" disabled={engines?.voicebox === false}>{t.engineVoicebox}</option>
        </select>
      </div>

      {mode === 'voicebox' && (
        <div className="vs-field">
          <label htmlFor="vs-vb-engine">{t.vbEngine}</label>
          <select id="vs-vb-engine" value={vbEngine} onChange={(e) => {
            setPresetVoice('');
            setVbEngine(e.target.value);
          }}>
            {VOICEBOX_ENGINES.map((e) => (
              <option key={e} value={e}>{e}</option>
            ))}
          </select>
          {vbEngine === 'qwen' && <><label htmlFor="vs-vb-model">{t.vbModel}</label><select id="vs-vb-model" value={modelSize} onChange={(e) => {
            setModelSize(e.target.value);
            try { localStorage.setItem('gv-voice-qwen-size', e.target.value); }
            catch { /* Session-only selection when browser storage is unavailable. */ }
          }}><option value="0.6B">Qwen 0.6B</option><option value="1.7B">Qwen 1.7B</option></select></>}
          {!manualMode && fallback && vbEngine === 'qwen' && <small>{t.localFallback}</small>}
          {modelUnavailable && <small role="status">{modelName} · {t.modelUnavailable}</small>}
          {modelUnavailable && <button type="button" className="vs-btn" disabled={busy || downloadBusy || downloading || engines?.voicebox !== true} onClick={() => void downloadModel()}>{downloadBusy || downloading ? t.downloadingModel : t.downloadModel}</button>}
          {unsupportedLanguage && <small role="status">{t.englishOnly}</small>}
        </div>
      )}

      {mode === 'voicebox' && presets.length > 0 && (
        <div className="vs-field">
          <label htmlFor="vs-vb-voice">{t.vbPresetVoice}</label>
          <select id="vs-vb-voice" value={presetVoice} onChange={(e) => setPresetVoice(e.target.value)}>
            <option value="" disabled={presetOnly}>{presetOnly ? t.presetRequired : t.vbVoiceFromSample}</option>
            {presets.map((v) => (
              <option key={v.voice_id} value={v.voice_id}>
                {v.name} ({v.language})
              </option>
            ))}
          </select>
          {!presetOnly && <small style={{ color: 'var(--vs-muted)' }}>{t.vbVoiceHint}</small>}
        </div>
      )}

      {mode === 'sample-engine' || (!presetOnly && !presetVoice) ? (
        <div className="vs-field">
          <label htmlFor="vs-sample">{t.cloneSelect}</label>
          <select id="vs-sample" value={sampleId} disabled={referenceBusy || busy} onChange={(e) => setSampleId(e.target.value)}>
            <option value="">—</option>
            {samples.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label} ({s.engine})
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {needsConsent && (mode === 'sample-engine' || !presetOnly) && <ConsentNotice />}
      {mode === 'voicebox' && sampleId && !presetVoice && !presetOnly && <div className="vs-field">
        {shortened && <>
          <label htmlFor="vs-reference-mode">{t.referenceMode}</label>
          <select id="vs-reference-mode" disabled={busy || referenceBusy} value={reference} onChange={e=>setChoice({id:sampleId,mode:e.target.value})}>
            <option value="first">{t.firstClip}</option>
            <option value="natural">{t.naturalClip}</option>
            <option value="expressive">{t.expressiveClip}</option>
          </select>
        </>}
        <label htmlFor="vs-reference-text">{t.sampleRefText}</label>
        <textarea id="vs-reference-text" value={referenceText} onChange={(e) => setReferenceText(e.target.value)} rows={3} disabled={busy || referenceBusy} />
        {shortened && <small>{reference === 'expressive' ? t.expressiveHelp : reference === 'natural' ? t.naturalHelp : t.clipHelp}</small>}
        {shortened && !needsConsent && <audio controls preload="none" style={{width:'100%'}} aria-label={t.referenceMode}
          src={API + '/api/voice-studio/samples/' + sampleId + '/reference?reference=' + reference + '&v=' + sampleRevision} />}
        <small>{t.referenceHelp}</small>
        {referenceMissing && <small role="status">{referenceText.trim() ? t.saveBeforeClone : t.transcribeBeforeClone}</small>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="vs-btn" disabled={busy || referenceBusy || !referenceText.trim()} onClick={() => void editReference(false)}>{t.saveReference}</button>
          <button type="button" className="vs-btn" disabled={needsConsent || busy || referenceBusy || engines?.voicebox !== true} onClick={() => void editReference(true)}>{referenceBusy ? t.referenceWorking : t.transcribeReference}</button>
        </div>
      </div>}

      {mode === 'voicebox' && vbEngine === 'qwen_custom_voice' && (
        <div className="vs-field">
          <label htmlFor="vs-instruct">{t.vbInstructions} (opcional)</label>
          <input
            id="vs-instruct"
            type="text"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="habla lento, susurrá, tono entusiasta…"
          />
          <small style={{ color: 'var(--vs-muted)' }}>{t.vbInstructionsHint}</small>
        </div>
      )}

      <div className="vs-field">
        <label htmlFor="vs-clone-text">{t.cloneText}</label>
        <textarea
          id="vs-clone-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          placeholder="Texto a sintetizar con la voz clonada…"
        />
        <small style={{ color: 'var(--vs-muted)' }}>{text.trim().length} caracteres</small>
      </div>

      <div className="vs-field">
        <label htmlFor="vs-clone-lang">{t.cloneLang} (opcional)</label>
        <select id="vs-clone-lang" value={lang} onChange={(e) => setLang(e.target.value)}>
          <option value="">— (usa la del sample)</option>
          <option value="es">es</option>
          <option value="en">en</option>
          <option value="pt">pt</option>
          <option value="zh">zh</option>
          <option value="ja">ja</option>
        </select>
      </div>

      {sampleEngineDown && (
        <div className="gv-notice" style={{ marginTop: 8 }} role="alert">
          {t.engineDown(selectedSample!.engine)} — {t.engineUnavailable}
        </div>
      )}

      <button
        type="button"
        className="vs-btn vs-btn-primary"
        onClick={() => void onClone()}
        disabled={needsConsent || busy || referenceBusy || text.trim().length < 5 || (mode === 'sample-engine' ? !sampleId || sampleEngineDown : engines?.voicebox !== true || !sampleId && !presetVoice || referenceMissing || presetOnly && !presetVoice || modelUnavailable || unsupportedLanguage)}
      >
        <Play size={14} /> {busy ? t.generating : t.clone}
      </button>
      {busy && <div role="status" className="vs-status" aria-live="polite">{t.generating} {elapsed} s. {t.generationWait}</div>}

      {error && (
        <div className="gv-notice" style={{ marginTop: 16 }} role="alert">
          {t.cloneError}: {error}
        </div>
      )}

      {result && (
        <div className="vs-status ok" style={{ marginTop: 16 }}>
          {t.cloneDone(result.provider)} ({result.engine ?? result.voice})
          {audioSrc && (
            <div style={{ marginTop: 8 }}>
              <audio controls src={audioSrc} style={{ width: '100%' }} />
            </div>
          )}
        </div>
      )}

      {historyError !== null && (
        <div className="gv-notice" role="alert">
          {t.historyFailed} {historyError}{' '}
          <button type="button" className="vs-btn" disabled={readingHistory} onClick={() => void refreshHistory()}>
            {t.retryRead}
          </button>
        </div>
      )}
      {history.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <h3 style={{ fontSize: 14, marginBottom: 8 }}>{t.historyTitle}</h3>
          <ul className="vs-history" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {history.map((g) => (
              <li
                key={g.id}
                className="vs-history-item"
                style={{
                  padding: '6px 0',
                  borderBottom: '1px solid var(--vs-border, #ffffff14)',
                  fontSize: 13,
                }}
              >
                <audio aria-label={`${t.audioPlayer}: ${g.sampleLabel ?? g.voice}`} controls preload="metadata" src={`${API}/api/voice-studio/generations/${g.id}/wav`} style={{ height: 36 }} />
                <span className="vs-history-text">
                  {g.text}
                </span>
                <span className="vs-history-provider">
                  {g.provider}
                  {g.voiceboxEngine ? ` / ${g.voiceboxEngine}` : ''}
                  {g.modelSize ? ` · ${g.modelSize}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {sampleState === 'ready' && samples.length === 0 && mode === 'sample-engine' && (
        <div className="gv-empty" style={{ marginTop: 16 }}>
          <AudioLines size={40} style={{ opacity: 0.3, marginBottom: 10 }} />
          <p style={{ fontWeight: 600 }}>{t.cloneEmptyTitle}</p>
          <p style={{ color: 'var(--vs-muted)', fontSize: 13, maxWidth: 420 }}>{t.cloneEmptyHelp}</p>
        </div>
      )}
    </div>
  );
}
