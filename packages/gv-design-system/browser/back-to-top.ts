/** Internal Vite entry. Geometry, contrast and focus come from the canonical shell. */
function installBackToTop() {
  const root = document.documentElement;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'gv-back-to-top';
  button.hidden = true;
  button.style.boxSizing = 'border-box';
  button.innerHTML = `<svg viewBox="0 0 44 44" width="40" height="40" aria-hidden="true" style="position:absolute;inset:1px" fill="none" stroke-width="2">
    <circle cx="22" cy="22" r="20" stroke="var(--gv-cyan)" pathLength="100" stroke-dasharray="100"/>
    <path d="M14 23l8-8 8 8M22 15v15" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
  const ring = button.querySelector('circle')!;
  ring.setAttribute('transform', 'rotate(-90 22 22)');
  const label = () => {
    const lang = root.lang.toLowerCase().split('-')[0];
    button.setAttribute(
      'aria-label',
      lang === 'en' ? 'Back to top' : lang === 'pt' ? 'Voltar ao topo' : 'Volver arriba',
    );
  };
  const update = () => {
    // In quirks mode the body scrolls and html.clientHeight can span the whole page.
    const max = (document.scrollingElement ?? root).scrollHeight - window.innerHeight;
    const hidden = max <= 0 || window.scrollY < Math.min(320, window.innerHeight / 2);
    if (button.hidden !== hidden) button.hidden = hidden;
    if (!hidden)
      ring.style.strokeDashoffset = String(100 * (1 - Math.min(1, window.scrollY / max)));
  };
  button.onclick = () => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduced ? 'instant' : 'smooth' });
    const first = document.querySelector<HTMLElement>(
      '.gv-topbar a[href],.gv-topbar button:not([disabled]),header button:not([disabled])',
    );
    if (first) first.focus({ preventScroll: true });
  };
  document.body.append(button);
  label();
  update();
  const observer = new MutationObserver(label);
  observer.observe(root, { attributes: true, attributeFilter: ['lang'] });
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update);
  return () => {
    observer.disconnect();
    window.removeEventListener('scroll', update);
    window.removeEventListener('resize', update);
    button.remove();
  };
}

if (
  typeof document !== 'undefined' &&
  document.body &&
  !document.querySelector('.gv-back-to-top')
) {
  const dispose = installBackToTop();
  (import.meta as ImportMeta & { hot?: { dispose(fn: () => void): void } }).hot?.dispose(dispose);
}
