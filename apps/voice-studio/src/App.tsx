/**
 * apps/voice-studio/src/App.tsx
 *
 * Shell del Voice Studio nativo de GV — replica el patrón oficial de
 * content-cms (app-shell + atmósfera gv-grid-bg/glows + gv-topbar-inner +
 * gv-main-nav/gv-view-tabs + gv-footer con gv-footer-brand).
 * Dos tabs: Samples (CRUD + grabador) + Clone (text→wav).
 */
import { useState } from 'react';
import { Languages, Mic, Sun, Moon, AudioLines } from 'lucide-react';
import { I18nProvider, useT, type Locale } from './i18n';
import SamplesPanel from './samples-panel';
import ClonePanel from './clone-panel';

type Tab = 'samples' | 'clone';

export default function App(): import('react').ReactElement {
  return (
    <I18nProvider>
      <AppShell />
    </I18nProvider>
  );
}

function AppShell(): import('react').ReactElement {
  const { locale, t } = useT();
  const [tab, setTab] = useState<Tab>('samples');
  const [cloneVisited, setCloneVisited] = useState(false);
  function openClone() {
    // Defer history and engine probes until first use, then keep the draft mounted.
    setCloneVisited(true);
    setTab('clone');
  }
  const [cloneSampleId, setCloneSampleId] = useState('');
  const [useQwen, setUseQwen] = useState(false);
  const [selectionRequest, setSelectionRequest] = useState(0);
  const [sampleRevision, setSampleRevision] = useState(0);
  const [theme, setTheme] = useState(() => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'));
  const labels =
    locale === 'en'
      ? { theme: 'Change theme', sections: 'Sections' }
      : locale === 'pt'
        ? { theme: 'Mudar tema', sections: 'Seções' }
        : { theme: 'Cambiar tema', sections: 'Secciones' };
  return (
    <div className="app-shell gv-app-shell">
      <div className="gv-grid-bg" />
      <div className="gv-glow-a" />
      <div className="gv-glow-b" />
      <header className="gv-topbar">
        <div className="gv-topbar-inner">
          <div className="gv-brand">
            <img className="gv-brand-logo" src="/gv-icon-transparent.svg" width={32} height={32} alt="GentleVanguard" />
            <span className="name gv-brand-wordmark">
              Gentle<span>Vanguard</span>
            </span>
            <span className="gv-shell-context">
              <small>Voice Studio</small>
            </span>
          </div>
          <nav className="gv-main-nav gv-view-tabs" aria-label={labels.sections}>
            <button type="button" className={tab === 'samples' ? 'active' : ''} onClick={() => setTab('samples')} aria-pressed={tab === 'samples'}>
              <Mic size={16} aria-hidden="true" /> {t.tabSamples}
            </button>
            <button type="button" className={tab === 'clone' ? 'active' : ''} onClick={openClone} aria-pressed={tab === 'clone'}>
              <AudioLines size={16} aria-hidden="true" /> {t.tabClone}
            </button>
          </nav>
          <div className="vs-controls">
            <LocaleSwitcher current={locale} />
            <button
              type="button"
              className="gv-icon-btn"
              aria-label={labels.theme}
              onClick={() => {
                const next = theme === 'light' ? 'dark' : 'light';
                setTheme(next);
                document.documentElement.dataset.theme = next;
                localStorage.setItem('gv-cc-theme', next);
              }}
            >
              {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
            </button>
          </div>
        </div>
      </header>

      <main className="vs-main">
        <span className="vs-eyebrow">STACK LOCAL · 100% PRIVADO</span>
        <h1>VOICE <span className="vs-title-accent">STUDIO</span></h1>
        <p className="vs-subtitle">{t.subtitle}</p>
        <div hidden={tab !== 'samples'}>
          <SamplesPanel onSamplesChanged={() => setSampleRevision((n) => n + 1)} onCloneSample={(id, qwen = false) => {
            setCloneSampleId(id);
            setUseQwen(qwen);
            setSelectionRequest((n) => n + 1);
            openClone();
          }} />
        </div>
        <div hidden={tab !== 'clone'}>
          {cloneVisited && (
            <ClonePanel selectedSampleId={cloneSampleId} sampleRevision={sampleRevision} selectionRequest={selectionRequest} useQwen={useQwen} />
          )}
        </div>
      </main>

      <footer className="gv-footer">
        <span className="gv-footer-brand">
          Gentle<span>Vanguard</span>
        </span>{' '}
        · <span>Voz nativa del stack — clonación con autorización</span> ·
        <span>local-first: tus muestras nunca salen de tu máquina</span>
      </footer>
    </div>
  );
}

function LocaleSwitcher({ current }: { current: Locale }): import('react').ReactElement {
  const { setLocale } = useT();
  return (
    <span className="gv-icon-btn gv-lang-dropdown-toggle gv-native-language">
      <Languages size={16} aria-hidden="true" />
      <select aria-label={current === 'en' ? 'Language' : 'Idioma'} value={current}
        onChange={(e) => setLocale(e.target.value as Locale)}>
        <option value="es">Español</option>
        <option value="en">English</option>
        <option value="pt">Português</option>
      </select>
    </span>
  );
}
