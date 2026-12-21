/** Confirmation shared by static clients and bundled apps. Only explicit acceptance resolves true. */
const copy = {
  es: ['Confirmar acción', 'Cancelar', 'Confirmar'],
  en: ['Confirm action', 'Cancel', 'Confirm'],
  pt: ['Confirmar ação', 'Cancelar', 'Confirmar'],
};

export function confirmAction(message: string): Promise<boolean> {
  const lang = (document.documentElement.lang || localStorage.getItem('gv-cc-lang') || 'es')
    .split('-')[0]
    .toLowerCase();
  const [title, cancel, confirm] = lang === 'pt' ? copy.pt : lang === 'en' ? copy.en : copy.es;
  if (document.querySelector('dialog[data-gv-confirm]')) return Promise.resolve(false);
  const dialog = document.createElement('dialog');
  if (typeof dialog.showModal !== 'function') return Promise.resolve(window.confirm(message));
  dialog.className = 'gv-dialog';
  dialog.dataset.gvConfirm = '';
  dialog.setAttribute('aria-label', title);
  dialog.setAttribute('aria-describedby', 'gv-confirm-message');
  const heading = document.createElement('h2');
  heading.textContent = title;
  const description = document.createElement('p');
  description.id = 'gv-confirm-message';
  description.style.whiteSpace = 'pre-wrap';
  description.style.overflowWrap = 'anywhere';
  description.textContent = message;
  const actions = document.createElement('form');
  actions.method = 'dialog';
  for (const [label, value] of [
    [cancel, 'cancel'],
    [confirm, 'confirm'],
  ]) {
    const button = document.createElement('button');
    button.className = value === 'cancel' ? 'gv-btn' : 'gv-btn gv-btn-primary';
    button.textContent = label;
    button.value = value;
    button.autofocus = value === 'cancel';
    actions.append(button);
  }
  dialog.append(heading, description, actions);
  document.body.append(dialog);
  return new Promise<boolean>((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        dialog.remove();
        resolve(dialog.returnValue === 'confirm');
      },
      { once: true },
    );
    dialog.showModal();
  });
}
