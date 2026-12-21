import { confirmAction } from '../../../packages/gv-design-system/browser/confirm';
/**
 * apps/voice-studio/src/samples-panel.tsx
 *
 * CRUD de voice samples: lista, upload (multipart), delete.
 * Sin librería externa para forms — controlled inputs.
 */
import { flushSync } from 'react-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Trash2, Upload, Plus, Square, AudioLines, BookOpenCheck, Scissors, Volume2, Undo2 } from 'lucide-react';
import { useT } from './i18n';
import { useVoiceRecorder } from './recorder';
import { captureLimit, clock, readings, rioplatense } from './reading';

import { API } from './api-base';
import { validSampleList } from './sample-list';

import { allowed, Evidence, useExpiry, type SampleConsent } from './consent';

interface SampleMeta extends SampleConsent {
  id: string;
  label: string;
  lang: string;
  engine: 'coqui-xtts' | 'openvoice-v2' | 'f5-tts';
  refText: string | null;
  ownerId: string;
  createdAt: string;
  sizeBytes: number;
  durationMs: number | null;
  hasTone: boolean;
  refFilename: string;
}

interface EngineCapabilities {
  voicebox?: boolean;
  'coqui-xtts': boolean;
  'openvoice-v2': boolean;
  'f5-tts': boolean;
}

async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

export default function SamplesPanel({ onCloneSample, onSamplesChanged }: { onCloneSample: (id: string, qwen?: boolean) => void; onSamplesChanged: () => void }): import('react').ReactElement {
  const { t, locale } = useT();
  const [readingSize, setReadingSize] = useState(21);
  const [conversation, setConversation] = useState(false);
  const passage = locale === 'es' && conversation ? { ...readings.es, ...rioplatense } : readings[locale];
  const [samples, setSamples] = useState<SampleMeta[]>([]);
  const [listState, setListState] = useState<'loading' | 'ready' | 'samplesFailed' | 'samplesInvalid'>('loading');
  const [healthFailed, setHealthFailed] = useState(false);
  const [reading, setReading] = useState(true);
  useExpiry(samples);
  const [engines, setEngines] = useState<EngineCapabilities | null>(null);
  const [status, setStatus] = useState<{ text: string; kind: 'ok' | 'error' | 'neutral' }>({
    text: '',
    kind: 'neutral',
  });
  const [showForm, setShowForm] = useState(false);
  const [showGuide, setShowGuide] = useState(true);
  const [busy, setBusy] = useState(false);
  const [engine, setEngine] = useState<SampleMeta['engine']>('coqui-xtts');
  const formRef = useRef<HTMLFormElement>(null);
  const [cleanCapture, setCleanCapture] = useState(false);
  const [attached, setAttached] = useState(false);
  const recorder = useVoiceRecorder();


  const refresh = useCallback(async ({ list: readList = true, health = true } = {}) => {
    setReading(true);
    await Promise.all([
      readList && apiGet<{ samples: SampleMeta[] }>('/api/voice-studio/samples').then((list) => {
        if (!validSampleList(list?.samples)) {
          setSamples([]);
          setListState('samplesInvalid');
          return;
        }
        setSamples(list.samples);
        setListState('ready');
      }).catch(() => {
        setSamples([]);
        setListState('samplesFailed');
      }),
      health && apiGet<{ engines: EngineCapabilities }>('/api/voice-studio/health').then((caps) => {
        const valid = (['coqui-xtts', 'openvoice-v2', 'f5-tts'] as const)
          .every((key) => typeof caps?.engines?.[key] === 'boolean');
        setEngines(valid ? caps.engines : null);
        setHealthFailed(!valid);
      }).catch(() => {
        setEngines(null);
        setHealthFailed(true);
      }),
    ]);
    setReading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (engines?.voicebox !== false) return;
    const poll = window.setInterval(() => void refresh({ list: false }), 5000);
    const limit = window.setTimeout(() => window.clearInterval(poll), 120000);
    return () => { window.clearTimeout(limit); window.clearInterval(poll); };
  }, [engines?.voicebox, refresh]);

  async function onSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const form = formRef.current;
    if (!form) return;
    const fd = new FormData(form);
    if (!fd.get('label') || !(fd.get('ref') instanceof File) || (fd.get('ref') as File).size === 0) {
      setStatus({ text: t.requiredField, kind: 'error' });
      return;
    }
    if ((engine === 'f5-tts' && !String(fd.get('refText') ?? '').trim()) ||
        (engine === 'openvoice-v2' && (!(fd.get('tone') instanceof File) || (fd.get('tone') as File).size === 0))) {
      setStatus({ text: engine === 'f5-tts' ? t.f5Requirement : t.openvoiceRequirement, kind: 'error' });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/voice-studio/samples`, {
        method: 'POST',
        body: fd,
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      const label = String(fd.get('label') ?? '');
      setStatus({ text: t.sampleCreated(label), kind: 'ok' });
      setShowForm(false);
      setAttached(false);
      form.reset();
      setEngine('coqui-xtts');
      await refresh();
      onSamplesChanged();
    } catch (err) {
      setStatus({ text: (err as Error).message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(id: string): Promise<void> {
    if (!(await confirmAction('¿Borrar muestra?'))) return;
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/voice-studio/samples/${id}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus({ text: t.sampleDeleted, kind: 'ok' });
      await refresh();
      onSamplesChanged();
    } catch (err) {
      setStatus({ text: (err as Error).message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  // ── Editor de sample (trim / normalize) ─────────────────────────────────
  const [editingId, setEditingId] = useState<string | null>(null);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const audioDurations = useRef<Record<string, number>>({});

  function openEditor(s: SampleMeta): void {
    setEditingId(s.id);
    const dur = audioDurations.current[s.id] ?? s.durationMs ?? 0;
    setTrimStart(0);
    setTrimEnd(Math.round(dur));
  }

  async function processSample(id: string, body: Record<string, unknown>, okMsg: string): Promise<void> {
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/voice-studio/samples/${id}/process`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setStatus({ text: okMsg, kind: 'ok' });
      setEditingId(null);
      // invalidar cache de duración: ref.wav cambió
      delete audioDurations.current[id];
      await refresh();
    } catch (err) {
      setStatus({ text: `${t.cloneError}: ${(err as Error).message}`, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function restoreSample(id: string): Promise<void> {
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/voice-studio/samples/${id}/restore`, { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus({ text: t.procRestored, kind: 'ok' });
      delete audioDurations.current[id];
      await refresh();
    } catch (err) {
      setStatus({ text: `${t.cloneError}: ${(err as Error).message}`, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="vs-panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h2 style={{ margin: 0 }}>{t.tabSamples}</h2>
        <button type="button" className="vs-btn vs-btn-primary" onClick={() => { setAttached(false); setEngine('coqui-xtts'); setShowForm((v) => !v); }}>
          <Plus size={14} /> {t.newSample}
        </button>
      </div>

      {(listState === 'samplesFailed' || listState === 'samplesInvalid' || healthFailed) && (
        <div className="gv-notice">
          <div className="gv-notice" role="alert">
            {listState === 'samplesFailed' || listState === 'samplesInvalid' ? t[listState] : null}
            {healthFailed && ' ' + t.healthFailed}
          </div>
          <button type="button" className="vs-btn" disabled={reading || busy}
            onClick={() => void refresh({ list: listState !== 'ready', health: healthFailed })}>
            {t.retryRead}
          </button>
        </div>
      )}

      {engines && (
        <div className="vs-engines" role="status">
          <div className="vs-engines-pills">
            {(['voicebox', 'coqui-xtts', 'openvoice-v2', 'f5-tts'] as const).map((e) => (
              <span key={e} className={`vs-pill ${engines[e] ? 'on' : ''}`}>
                {engines[e] ? t.engineUp(e) : t.engineDown(e)}
              </span>
            ))}
          </div>
          {engines.voicebox && <p className="vs-engines-note">{t.voiceboxHelp}</p>}
          {!engines.voicebox && !engines['coqui-xtts'] && !engines['openvoice-v2'] && !engines['f5-tts'] && (
            <p className="vs-engines-note">{t.noEnginesHelp}</p>
          )}
        </div>
      )}

      {status.text && (
        <div role={status.kind === 'error' ? 'alert' : 'status'} className={`vs-status ${status.kind === 'ok' ? 'ok' : status.kind === 'error' ? 'error' : ''}`}>
          {status.text}
        </div>
      )}

      {/* Grabador y guía SIEMPRE visibles: la acción principal es grabar. */}
      {/* ── Guía: cómo hacer una buena muestra ── */}
      <div className="vs-guide">
        <button type="button" className="vs-guide-head" onClick={() => setShowGuide((v) => !v)} aria-expanded={showGuide}>
          <BookOpenCheck size={16} /> {t.guideTitle}
          <span className="vs-guide-toggle">{showGuide ? '−' : '+'}</span>
        </button>
        {showGuide && (
          <ol className="vs-guide-steps">
            <li>{t.guideStep1}</li>
            <li>{passage.help}</li>
            <li>{t.guideStep3}</li>
            <li>{t.guideStep4}</li>
          </ol>
        )}
        {showGuide && (
          <div className="vs-guide-text">
            {locale === 'es' && <div className="vs-field">
              <label htmlFor="vs-reading-style">Texto para grabar</label>
              <select id="vs-reading-style" value={conversation ? 'chat' : 'story'} onChange={e=>setConversation(e.target.value === 'chat')}>
                <option value="story">Relato</option>
                <option value="chat">Conversación rioplatense</option>
              </select>
            </div>}
            <div className="vs-reading-head">
              <strong>{passage.title}</strong>
              <label>{passage.size}
                <input type="range" min="18" max="32" step="1" value={readingSize}
                  onChange={(e) => setReadingSize(Number(e.target.value))} />
                <output>{readingSize} px</output>
              </label>
            </div>
            <div key={passage.title} className="vs-reading" tabIndex={0} role="region" aria-label={passage.title}
              style={{ fontSize: readingSize }}>
              {passage.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
            </div>
          </div>
        )}
      </div>

      {/* ── Grabador nativo ── */}
      <div className="vs-recorder">
        <div className="vs-field" style={{ marginBottom: 12 }}>
          <label><input type="checkbox" checked={cleanCapture} disabled={recorder.state.recording}
            onChange={(e) => setCleanCapture(e.target.checked)} /> {t.cleanCapture}</label>
          {cleanCapture && <small>{t.cleanHelp}</small>}
        </div>
        <div className="vs-recorder-main">
          {!recorder.state.recording ? (
            <button type="button" className="vs-btn vs-btn-primary vs-rec-btn" onClick={() => void recorder.start(cleanCapture)}>
              <Mic size={16} /> {t.recStart}
            </button>
          ) : (
            <button type="button" className="vs-btn vs-rec-btn vs-rec-stop" onClick={recorder.stop}>
              <Square size={16} /> {t.recStop}
            </button>
          )}
          <div className="vs-rec-meter" aria-hidden="true">
            <div className="vs-rec-meter-fill" style={{ width: `${Math.round(recorder.state.level * 100)}%` }} />
          </div>
          <span className="vs-rec-time">
              {clock(recorder.state.seconds)} / {clock(captureLimit)}
          </span>
        </div>
        {recorder.state.error && <div className="vs-rec-error">{t.recError}: {recorder.state.error}</div>}
        {recorder.result && (
          <div className="vs-rec-result">
            <small role="status" style={{ flexBasis: '100%' }}>{t.draftReady}</small>
            <AudioLines size={16} />
            <audio controls src={recorder.result.url} style={{ height: 36 }} />
              <a href={recorder.result.url} download={recorder.result.file.name}>{passage.save}</a>
            <button
              type="button"
              className="vs-btn vs-btn-primary"
              onClick={() => {
                flushSync(() => setShowForm(true));
                const input = document.getElementById('vs-ref') as HTMLInputElement | null;
                if (!input) return;
                const dt = new DataTransfer();
                dt.items.add(recorder.result!.file);
                input.files = dt.files;
                input.dispatchEvent(new Event('change', { bubbles: true }));
                const label = document.getElementById('vs-label') as HTMLInputElement | null;
                if (label && !label.value) label.value = locale === 'es' && conversation ? t.conversationName : passage.title;
                setEngine('coqui-xtts');
                setAttached(true);
                label?.focus();
                recorder.reset();
              }}
            >
              <Upload size={14} /> {t.recUse}
            </button>
            <button type="button" className="vs-btn" onClick={recorder.reset}>
              {t.recDiscard}
            </button>
          </div>
        )}
      </div>


      {showForm && (
        <form ref={formRef} onSubmit={(e) => void onSubmit(e)} style={{ marginBottom: 24 }}>
          {attached && <p role="status">{t.draftAttached}</p>}
          <div className="vs-form-grid">
            <div className="vs-field">
              <label htmlFor="vs-label">{t.sampleLabel} <span className="vs-req">*</span></label>
              <input id="vs-label" name="label" required type="text" placeholder="Emma — narración" />
            </div>
            <div className="vs-field">
              <label htmlFor="vs-lang">{t.sampleLang}</label>
              <select id="vs-lang" name="lang" defaultValue={locale}>
                <option value="es">es</option>
                <option value="en">en</option>
                <option value="pt">pt</option>
                <option value="zh">zh</option>
                <option value="ja">ja</option>
              </select>
            </div>
            <div className="vs-field">
              <label htmlFor="vs-engine">{t.sampleEngine}</label>
              <select id="vs-engine" name="engine" value={engine} onChange={(e) => { setEngine(e.target.value as SampleMeta['engine']); setStatus({ text: '', kind: 'neutral' }); }}>
                <option value="coqui-xtts">{t.wavLabel}</option>
                <option value="openvoice-v2">openvoice-v2 (MIT)</option>
                <option value="f5-tts">f5-tts (MIT)</option>
              </select>
              <small role="status">{engine === 'openvoice-v2' ? t.openvoiceRequirement : engine === 'f5-tts' ? t.f5Requirement : t.wavHelp}</small>
              {engines?.[engine] === false && !(engine === 'coqui-xtts' && engines.voicebox) && <small role="status">{t.engineUnavailable}</small>}
            </div>
            <div className="vs-field">
              <label htmlFor="vs-owner">{t.sampleOwner} <span className="vs-req">*</span></label>
              <input id="vs-owner" name="ownerId" type="text" defaultValue="team-gv" required />
            </div>
            <div className="vs-field" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="vs-reftext">{t.sampleRefText}</label>
              <input id="vs-reftext" name="refText" type="text" required={engine === 'f5-tts'} placeholder={t.refTextHint} />
            </div>
            <div className="vs-field">
              <label htmlFor="vs-ref">{t.upload} <span className="vs-req">*</span> <small className="vs-hint">{t.orRecord}</small></label>
              <input id="vs-ref" name="ref" onChange={() => setAttached(false)} type="file" accept="audio/wav,audio/x-wav,.wav" required />
            </div>
            {engine === 'openvoice-v2' && <div className="vs-field">
              <label htmlFor="vs-tone">{t.uploadTone}</label>
              <input id="vs-tone" name="tone" type="file" accept=".pkl,application/octet-stream" required />
            </div>}
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="vs-btn" onClick={() => { setShowForm(false); setStatus({ text: '', kind: 'neutral' }); }} disabled={busy}>
              {t.cancel}
            </button>
            <button type="submit" className="vs-btn vs-btn-primary" disabled={busy}>
              <Upload size={14} /> {busy ? t.savingSample : t.create}
            </button>
          </div>
        </form>
      )}

      {listState === 'loading' ? <p role="status">{t.loadingSamples}</p> : listState !== 'ready' ? null : samples.length === 0 ? (
        <div className="gv-empty">
          <Mic size={48} style={{ opacity: 0.3, marginBottom: 12 }} />
          <p>{t.empty}</p>
        </div>
      ) : (
        <div className="vs-list">
          {samples.map((s) => (
            <div key={s.id} className="vs-card">
              <div className="vs-card-label">{s.label}</div>
              <div className="vs-card-meta">
                <span className="vs-card-engine">{s.engine === 'coqui-xtts' ? t.wavLabel : s.engine}</span>
                <span>{s.lang}</span>
                <span>{t.sampleSize(s.sizeBytes)}</span>
                {s.hasTone && <span className="vs-pill on">tone.pkl</span>}
              </div>
              <Evidence sample={s} changed={(consent) => {
                setSamples((list) => list.map((item) => item.id === s.id ? { ...item, consent } : item));
                onSamplesChanged();
              }} />
              <audio
                className="vs-audio-player"
                controls
                src={`${API}/api/voice-studio/file/${s.id}/${s.refFilename}`}
                onLoadedMetadata={(e) => {
                  // duración real (ms) para el editor de trim
                  const d = (e.currentTarget as HTMLAudioElement).duration;
                  if (Number.isFinite(d)) audioDurations.current[s.id] = d * 1000;
                }}
              />
              <div className="vs-card-actions">
                <button type="button" className="vs-btn vs-btn-primary" onClick={() => onCloneSample(s.id)} disabled={busy || !allowed(s)}>{t.cloneSample}</button>
                {engines?.voicebox && (
                  <button type="button" className="vs-btn" onClick={() => onCloneSample(s.id, true)}
                    disabled={busy || !allowed(s)}>{passage.qwen}</button>
                )}
                <button
                  type="button"
                  className="vs-btn"
                  onClick={() => (editingId === s.id ? setEditingId(null) : openEditor(s))}
                  disabled={busy}
                >
                  <Scissors size={12} /> {editingId === s.id ? t.procClose : t.procEdit}
                </button>
                <button
                  type="button"
                  className="vs-btn"
                  onClick={() => void processSample(s.id, { normalize: true }, t.procNormalized)}
                  disabled={busy}
                >
                  <Volume2 size={12} /> {t.procNormalize}
                </button>
                <button
                  type="button"
                  className="vs-btn"
                  onClick={() => void restoreSample(s.id)}
                  disabled={busy}
                  aria-label={t.procRestore}
                >
                  <Undo2 size={12} /> {t.procRestore}
                </button>
                <button
                  type="button"
                  className="vs-btn vs-btn-danger"
                  onClick={() => void onDelete(s.id)}
                  disabled={busy}
                  aria-label={`${t.delete} ${s.label}`}
                >
                  <Trash2 size={12} /> {t.delete}
                </button>
              </div>
              {editingId === s.id && (
                <div className="vs-edit" style={{ borderTop: '1px solid var(--vs-border, #ffffff14)', paddingTop: 10, marginTop: 8 }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
                    <div className="vs-field" style={{ marginBottom: 0 }}>
                      <label htmlFor={`vs-trim-a-${s.id}`}>{t.trimStartMs}</label>
                      <input
                        id={`vs-trim-a-${s.id}`}
                        type="number"
                        min={0}
                        max={trimEnd}
                        value={trimStart}
                        onChange={(e) => setTrimStart(Number(e.target.value))}
                        style={{ width: 96 }}
                      />
                    </div>
                    <div className="vs-field" style={{ marginBottom: 0 }}>
                      <label htmlFor={`vs-trim-b-${s.id}`}>{t.trimEndMs}</label>
                      <input
                        id={`vs-trim-b-${s.id}`}
                        type="number"
                        min={trimStart}
                        value={trimEnd}
                        onChange={(e) => setTrimEnd(Number(e.target.value))}
                        style={{ width: 96 }}
                      />
                    </div>
                    <button
                      type="button"
                      className="vs-btn vs-btn-primary"
                      disabled={busy || trimEnd - trimStart < 100}
                      onClick={() =>
                        void processSample(
                          s.id,
                          { trim: { startMs: trimStart, endMs: trimEnd } },
                          t.procTrimmed,
                        )
                      }
                    >
                      <Scissors size={12} /> {t.procApplyTrim}
                    </button>
                    <small style={{ color: 'var(--vs-muted)' }}>
                      {t.durationMs(Math.max(0, trimEnd - trimStart))}
                    </small>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
