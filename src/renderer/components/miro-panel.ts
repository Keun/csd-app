import type { MiroBounds, MiroState } from '../../shared/types';
import { h } from '../dom';
import { icon } from '../icons';

// Het Miro-kader in de lay-out. Het echte bord is een aparte view van het
// hoofdproces die precies over het kader wordt gelegd; hier staan alleen de
// laad- en foutmelding die eronder zichtbaar zijn zolang het bord er niet is.

export interface MiroPanelHandlers {
  onRetry(): void;
}

export function createMiroPanel(handlers: MiroPanelHandlers) {
  const content = h('div', { class: 'miro-status' });
  const frame = h('div', { class: 'miro-frame' }, content);
  const el = h('aside', { class: 'miro-slot', attrs: { 'aria-label': 'Miro-bord' } }, frame);

  function setState(state: MiroState | null): void {
    frame.dataset.state = state?.state ?? 'loading';
    if (!state || state.state === 'loading') {
      content.replaceChildren(
        h('span', { class: 'spinner', attrs: { 'aria-hidden': 'true' } }),
        h('p', { class: 'miro-status__text', attrs: { role: 'status' } }, 'Miro laden…'),
      );
      return;
    }
    if (state.state === 'ready') {
      content.replaceChildren();
      return;
    }
    const retry = h(
      'button',
      { class: 'button button--primary', attrs: { type: 'button' } },
      'Opnieuw proberen',
    );
    retry.addEventListener('click', handlers.onRetry);
    const parts: Node[] = [
      icon('triangle-alert', 28, 'icon miro-status__icon'),
      h('p', { class: 'miro-status__title' }, 'Miro kan niet worden geladen'),
      h('p', { class: 'miro-status__text', attrs: { role: 'alert' } }, state.message),
    ];
    if (state.retryInSeconds) {
      parts.push(
        h(
          'p',
          { class: 'miro-status__hint' },
          `Wordt over ${state.retryInSeconds} seconden vanzelf opnieuw geprobeerd.`,
        ),
      );
    }
    content.replaceChildren(...parts, retry);
  }

  /** Binnenkant van het kader (zonder de rand), in CSS-pixels t.o.v. het venster. */
  function bounds(): MiroBounds | null {
    const rect = frame.getBoundingClientRect();
    if (frame.clientWidth < 1 || frame.clientHeight < 1) return null;
    return {
      x: rect.left + frame.clientLeft,
      y: rect.top + frame.clientTop,
      width: frame.clientWidth,
      height: frame.clientHeight,
    };
  }

  setState(null);
  return { el, frame, setState, bounds };
}
