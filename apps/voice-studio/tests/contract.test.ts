/**
 * apps/voice-studio/tests/contract.test.ts
 *
 * Contract tests del Voice Studio:
 *   - UI: endpoints consumidos, polling, engine status pill, sample CRUD, clone
 *   - server: HTTP routes matching, security (path traversal), CORS, error handling
 *
 * Sigue el patrón de accessibility.test.ts — leer el archivo y verificar patrones.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

import { apiBase } from '../src/api-base';

const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const samplesPanelSource = readFileSync(new URL('../src/samples-panel.tsx', import.meta.url), 'utf8');
const clonePanelSource = readFileSync(new URL('../src/clone-panel.tsx', import.meta.url), 'utf8');
const httpSource = readFileSync(new URL('../server/http.ts', import.meta.url), 'utf8');
const voiceboxSource = readFileSync(new URL('../server/voicebox.ts', import.meta.url), 'utf8');
const editorSource = readFileSync(new URL('../server/audio-editor.ts', import.meta.url), 'utf8');
const serverSource = readFileSync(new URL('../server/server.ts', import.meta.url), 'utf8');
const storeSource = readFileSync(new URL('../server/voice-store.ts', import.meta.url), 'utf8');

describe('Voice Studio — UI contract', () => {
  it('mounts the two expected tabs (Samples + Clone)', () => {
    expect(appSource).toMatch(/tabSamples/);
    expect(appSource).toMatch(/tabClone/);
    expect(appSource).toMatch(/<SamplesPanel\s/);
    expect(appSource).toMatch(/<ClonePanel\s/);
  });

  it('uses I18nProvider + useT() for localized labels', () => {
    expect(appSource).toMatch(/<I18nProvider>/);
    expect(appSource).toMatch(/const \{ locale, t \} = useT\(\)/);
    expect(samplesPanelSource).toMatch(/const \{ t, locale \} = useT\(\)/);
    expect(samplesPanelSource).toContain('readings[locale]');
    expect(clonePanelSource).toMatch(/const \{ t \} = useT\(\)/);
  });

  it('supports es/en/pt locales (no en-only fallback)', () => {
    const i18nSource = readFileSync(new URL('../src/i18n.tsx', import.meta.url), 'utf8');
    expect(i18nSource).toMatch(/es:/);
    expect(i18nSource).toMatch(/en:/);
    expect(i18nSource).toMatch(/pt:/);
  });
});

describe('Voice Studio — SamplesPanel HTTP contract', () => {
  it('consumes GET /api/voice-studio/samples', () => {
    expect(samplesPanelSource).toMatch(/apiGet.*\/api\/voice-studio\/samples/);
  });

  it('consumes GET /api/voice-studio/health (engine capabilities)', () => {
    expect(samplesPanelSource).toMatch(/\/api\/voice-studio\/health/);
  });

  it('POSTs multipart to /api/voice-studio/samples with FormData', () => {
    expect(samplesPanelSource).toMatch(/method: 'POST'/);
    expect(samplesPanelSource).toMatch(/body: fd/);
    expect(samplesPanelSource).toMatch(/\/api\/voice-studio\/samples/);
  });

  it('DELETEs samples only after canonical confirmation', () => {
    expect(samplesPanelSource).toMatch(/method: 'DELETE'/);
    expect(samplesPanelSource).toMatch(/async function onDelete[^}]+if \(!\(await confirmAction\(.+\)\)\) return;[^}]+fetch\(/);
  });

  it('serves ref.wav via /api/voice-studio/file/:id/:name in audio element', () => {
    expect(samplesPanelSource).toMatch(/<audio/);
    expect(samplesPanelSource).toMatch(/\/api\/voice-studio\/file\//);
  });

  it('surfaces engine status pills (on/off per engine)', () => {
    expect(samplesPanelSource).toMatch(/vs-pill/);
    expect(samplesPanelSource).toMatch(/engines\[e\] \? t\.engineUp/);
  });
});

describe('Voice Studio — ClonePanel HTTP contract', () => {
  it('POSTs JSON to /api/voice-studio/clone', () => {
    expect(clonePanelSource).toMatch(/\/api\/voice-studio\/clone/);
    expect(clonePanelSource).toMatch(/content-type.*application\/json/);
  });

  it('validates text length client-side (≥ 5 chars)', () => {
    expect(clonePanelSource).toMatch(/text\.trim\(\)\.length < 5/);
  });

  it('renders generated audio result', () => {
    expect(clonePanelSource).toMatch(/t\.cloneDone/);
    expect(clonePanelSource).toMatch(/cloneError/);
  });
});

describe('Voice Studio — HTTP server contract', () => {
  it('declares all 7 expected endpoints with the right paths', () => {
    expect(httpSource).toMatch(/\/api\/voice-studio\/health/);
    expect(httpSource).toMatch(/\/api\/voice-studio\/samples/);
    expect(httpSource).toMatch(/getMatch\[1\]/);
    expect(httpSource).toMatch(/patchMatch\[1\]/);
    expect(httpSource).toMatch(/delMatch\[1\]/);
    expect(httpSource).toMatch(/\/api\/voice-studio\/clone/);
    expect(httpSource).toMatch(/\/api\/voice-studio\/file\//);
  });

  it('rejects path traversal on file endpoint (.., leading dot)', () => {
    expect(httpSource).toMatch(/name\.includes\('\.\.'\)/);
    expect(httpSource).toMatch(/name\.startsWith\('\.'\)/);
  });

  it('enforces sampleDir containment on file serving', () => {
    expect(httpSource).toMatch(/filePath\.startsWith\(path\.resolve\(sampleDir\)/);
  });

  it('serves audio/wav for .wav files', () => {
    expect(httpSource).toMatch(/audio\/wav/);
  });

  it('parses multipart/form-data natively (no external deps)', () => {
    expect(httpSource).toMatch(/function parseMultipart/);
    expect(httpSource).toMatch(/Content-Disposition: form-data/);
  });

  it('maps engines from sample.engine to EnvCoctor-based providers', () => {
    expect(httpSource).toMatch(/function engineFromSample/);
    expect(httpSource).toMatch(/new CoquiXtsProvider/);
    expect(httpSource).toMatch(/new OpenVoiceV2Provider/);
    expect(httpSource).toMatch(/new F5TtsProvider/);
  });

  it('probes configured sidecars with a timeout instead of trusting env alone', () => {
    expect(httpSource).toMatch(/function probeEngine/);
    expect(httpSource).toMatch(/AbortController/);
    expect(httpSource).toMatch(/configured/);
    expect(httpSource).toMatch(/Object\.fromEntries\(entries\)/);
  });

  it('validates engine is in ALLOWED_ENGINES whitelist', () => {
    expect(httpSource).toMatch(/ALLOWED_ENGINES\.includes\(engineRaw\)/);
  });

  it('enables CORS for dev (access-control-allow-*)', () => {
    expect(serverSource).toMatch(/access-control-allow-origin/);
    expect(serverSource).toMatch(/OPTIONS/);
  });
});

describe('Voice Studio — store (filesystem) contract', () => {
  it('storage layout: samples/<id>/ with meta + ref.wav (+ optional tone.pkl)', () => {
    expect(storeSource).toContain("path.join(getSamplesDir(), id)");
    expect(storeSource).toMatch(/ref\.wav/);
    expect(storeSource).toMatch(/tone\.pkl/);
    expect(storeSource).toMatch(/index\.json/);
  });

  it('validates label + refBytes required on create', () => {
    expect(storeSource).toMatch(/label is required/);
    expect(storeSource).toMatch(/refBytes is required/);
  });

  it('enforces engine-specific requirements (F5 needs refText, OpenVoice needs tone)', () => {
    expect(storeSource).toMatch(/F5-TTS requires refText/);
    expect(storeSource).toMatch(/OpenVoice v2 requires toneBytes/);
  });

  it('delete removes both fs files and index entry', () => {
    expect(storeSource).toMatch(/fs\.rm.*recursive.*force/);
    expect(storeSource).toMatch(/index\.splice\(idx, 1\)/);
  });
});

describe('Voice Studio — base URL pinning', () => {
  it('both panels use one configurable loopback API', () => {
    for (const src of [samplesPanelSource, clonePanelSource]) {
      expect(src).toContain("import { API } from './api-base'");
      expect(src).not.toContain('127.0.0.1:5177');
    }
    expect(apiBase(undefined)).toBe('http://127.0.0.1:5177');
    expect(apiBase('31817')).toBe('http://127.0.0.1:31817');
    for (const invalid of ['0', '65536', '3000/path', '1.2']) {
      expect(() => apiBase(invalid)).toThrow();
    }
  });
});

describe('Voice Studio — Voicebox bridge contract (MIT sidecar, no AGPL)', () => {
  it('server declares voicebox endpoints (status, presets, bridge)', () => {
    expect(httpSource).toMatch(/\/api\/voice-studio\/voicebox\/status/);
    expect(httpSource).toMatch(/\/api\/voice-studio\/voicebox\/presets/);
    expect(httpSource).toMatch(/\/api\/voice-studio\/voicebox\/bridge/);
  });

  it('bridges a local sample into a Voicebox cloned profile (deterministic name)', () => {
    expect(voiceboxSource).toMatch(/bridgeProfileName/);
    expect(voiceboxSource).toMatch(/GV \$\{sampleId\}/);
    expect(voiceboxSource).toMatch(/voice_type: 'cloned'/);
    expect(voiceboxSource).toMatch(/reference_text/);
  });

  it('uses the shared Voicebox compatibility adapter', () => {
    expect(voiceboxSource).toMatch(/requestVoiceboxSpeech/);
  });

  it('validates preset engine whitelist (kokoro | qwen_custom_voice)', () => {
    expect(httpSource).toMatch(/engine !== 'kokoro' && engine !== 'qwen_custom_voice'/);
  });

  it('clone mode voicebox requires sampleId or presetVoice', () => {
    expect(httpSource).toMatch(/requiere sampleId \(clonado\) o presetVoice/);
  });

  it('UI offers the voicebox engine in the generation motor selector', () => {
    expect(clonePanelSource).toMatch(/engineVoicebox/);
    expect(clonePanelSource).toMatch(/voicebox\/presets\?engine=/);
    expect(clonePanelSource).toMatch(/instructions/);
  });
});

describe('Voice Studio — generations history contract', () => {
  it('declares list/wav/delete endpoints', () => {
    expect(httpSource).toMatch(/\/api\/voice-studio\/generations/);
    expect(httpSource).toMatch(/generations\\\/\(\[A-Za-z0-9_-\]\+\)\\\/wav/);
    expect(httpSource).toMatch(/deleteGeneration/);
  });

  it('records every generation (history record generationId in response)', () => {
    expect(httpSource).toMatch(/recordWav/);
    expect(httpSource).toMatch(/generationId/);
  });

  it('UI lists previous generations with audio playback', () => {
    expect(clonePanelSource).toMatch(/voice-studio\/generations/);
    expect(clonePanelSource).toMatch(/historyTitle/);
    expect(clonePanelSource).toMatch(/<audio controls/);
  });
});

describe('Voice Studio — sample editor contract (trim/normalize nativo)', () => {
  it('exposes process + restore endpoints with first-edit backup', () => {
    expect(httpSource).toMatch(/\/process\$/);
    expect(httpSource).toMatch(/\/restore\$/);
    expect(httpSource).toMatch(/backupOriginalIfNeeded/);
    expect(httpSource).toMatch(/restoreOriginal/);
  });

  it('editor validates empty plan and protects against micro-trims', () => {
    expect(editorSource).toMatch(/plan vacío/);
    expect(editorSource).toMatch(/< 100ms de audio/);
  });

  it('editor is native DSP (pure TS, PCM16): no ffmpeg, no external deps', () => {
    expect(editorSource).toMatch(/readPcmWav/);
    expect(editorSource).toMatch(/writePcmWav/);
    expect(editorSource).toMatch(/scaleAmplitude/);
    expect(editorSource).toMatch(/NORMALIZE_TARGET/);
  });

  it('UI surfaces edit actions (edit, normalize, restore) in sample cards', () => {
    expect(samplesPanelSource).toMatch(/procEdit/);
    expect(samplesPanelSource).toMatch(/procNormalize/);
    expect(samplesPanelSource).toMatch(/procRestore/);
    expect(samplesPanelSource).toMatch(/\/process/);
    expect(samplesPanelSource).toMatch(/\/restore/);
    expect(samplesPanelSource).toMatch(/onLoadedMetadata/);
  });
});
