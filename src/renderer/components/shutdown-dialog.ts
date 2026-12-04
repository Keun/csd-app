import { h } from '../dom';
import { icon } from '../icons';

// Afsluitvenster in macOS-stijl: vervaagde achtergrond, gecentreerd paneel met
// aan/uit-icoon en drie knoppen. Zet uit (Enter), Sluit app, Annuleer (Esc).
// Het uitzetten zelf doet het hoofdproces; hier wordt het alleen gevraagd.

/** Haken van de app: Miro even wegzetten zolang het venster open is. */
export interface OverlayHooks {
  beforeOpen(): Promise<void>;
  afterClose(): void;
}

let hooks: OverlayHooks | null = null;
let openDialog: { close(): void } | null = null;

/** De app registreert hier haken (geeft een functie die ze weer weghaalt). */
export function setOverlayHooks(next: OverlayHooks): () => void {
  hooks = next;
  return () => {
    if (hooks === next) hooks = null;
  };
}

export function isShutdownDialogOpen(): boolean {
  return openDialog !== null;
}

const DRY_RUN_CLOSE_MS = 2500;

/** Opent het afsluitvenster (doet niets als het al open is). */
export async function openShutdownDialog(): Promise<void> {
  if (openDialog) return;
  const api = window.piPlanner;
  const placeholder = { close: () => undefined };
  openDialog = placeholder; // tegen dubbel openen tijdens beforeOpen
  try {
    await hooks?.beforeOpen();
  } catch {
    // Miro wegzetten mislukt? Het venster moet toch open kunnen.
  }
  if (openDialog !== placeholder) return;

  const previousFocus = document.activeElement as HTMLElement | null;
  const title = h('h2', { class: 'dialog__title', attrs: { id: 'shutdown-title' } });
  const text = h('p', { class: 'dialog__text', attrs: { id: 'shutdown-text' } });
  const status = h('div', { class: 'dialog__status' });
  const buttons = h('div', { class: 'dialog__buttons' });
  const dialog = h(
    'div',
    {
      class: 'dialog',
      attrs: {
        role: 'alertdialog',
        'aria-modal': 'true',
        'aria-labelledby': 'shutdown-title',
        'aria-describedby': 'shutdown-text',
      },
    },
    h('div', { class: 'dialog__icon' }, icon('power', 28)),
    title,
    text,
    status,
    buttons,
  );
  const backdrop = h('div', { class: 'dialog-backdrop' }, dialog);
  document.body.append(backdrop);

  let busy = false;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  function button(label: string, kind: 'primary' | 'secondary', onClick: () => void) {
    const b = h('button', { class: `button button--${kind}`, attrs: { type: 'button' } }, label);
    b.addEventListener('click', onClick);
    return b;
  }

  function showQuestion(error?: string): void {
    busy = false;
    title.textContent = error ? 'Uitzetten is niet gelukt' : 'Wil je de Raspberry Pi nu uitzetten?';
    text.textContent =
      error ??
      'Zet de Pi altijd zo uit: de stekker eruit trekken kan de geheugenkaart beschadigen.';
    dialog.classList.toggle('dialog--error', Boolean(error));
    status.replaceChildren();
    const primary = button(
      error ? 'Opnieuw proberen' : 'Zet uit',
      'primary',
      () => void shutdown(),
    );
    buttons.replaceChildren(
      primary,
      button('Sluit app', 'secondary', () => void quit()),
      button('Annuleer', 'secondary', close),
    );
    primary.focus();
  }

  function showBusy(message: string): void {
    busy = true;
    title.textContent = message;
    text.textContent = '';
    status.replaceChildren(h('span', { class: 'spinner', attrs: { 'aria-hidden': 'true' } }));
    buttons.replaceChildren();
    dialog.focus();
  }

  async function shutdown(): Promise<void> {
    if (busy) return;
    showBusy('De Raspberry Pi wordt uitgezet…');
    const result = await api.requestShutdown().catch(() => null);
    if (!result) return showQuestion('Het hoofdproces reageert niet.');
    if (!result.ok) return showQuestion(result.message);
    if (result.dryRun) {
      busy = false;
      title.textContent = 'Proefmodus';
      text.textContent = 'De Pi wordt niet echt uitgezet (DRY_RUN). Zie het logboek.';
      status.replaceChildren();
      closeTimer = setTimeout(close, DRY_RUN_CLOSE_MS);
    }
    // Anders gaat de Pi nu uit; de melding blijft staan tot het scherm zwart wordt.
  }

  async function quit(): Promise<void> {
    if (busy) return;
    showBusy('App wordt gesloten…');
    await api.quitApp().catch(() => showQuestion('De app kon niet worden gesloten.'));
  }

  function focusable(): HTMLElement[] {
    return [...buttons.querySelectorAll<HTMLButtonElement>('button')];
  }

  // Alle toetsen blijven in het venster (geen kalendernavigatie erachter).
  function onKey(e: KeyboardEvent): void {
    e.stopImmediatePropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!busy) close();
      return;
    }
    const items = focusable();
    if (e.key === 'Tab') {
      e.preventDefault();
      if (items.length === 0) return;
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length;
      items[next]?.focus();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      // Zelf afhandelen: de knop met focus, anders de standaardknop (Zet uit).
      e.preventDefault();
      if (e.repeat) return;
      const focused = items.find((b) => b === document.activeElement);
      (focused ?? items[0])?.click();
    }
  }
  window.addEventListener('keydown', onKey, true);

  function close(): void {
    if (closeTimer) clearTimeout(closeTimer);
    window.removeEventListener('keydown', onKey, true);
    openDialog = null;
    backdrop.classList.add('is-closing');
    const done = () => {
      backdrop.remove();
      hooks?.afterClose();
      previousFocus?.focus?.();
    };
    backdrop.addEventListener('animationend', done, { once: true });
    setTimeout(() => backdrop.isConnected && done(), 300); // zonder animaties
  }

  dialog.tabIndex = -1;
  openDialog = { close };
  showQuestion();
}
