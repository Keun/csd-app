import type { SyncStatus } from '../../shared/types';
import type { Formatters } from '../dates';
import { h } from '../dom';
import { icon } from '../icons';

export type ViewName = 'year' | 'month' | 'upcoming';

const VIEWS: { id: ViewName; label: string }[] = [
  { id: 'year', label: 'Jaar' },
  { id: 'month', label: 'Maand' },
  { id: 'upcoming', label: 'Komend' },
];

export interface MenubarHandlers {
  onView(view: ViewName): void;
  onToggleMiro(): void;
}

export interface MenubarState {
  view: ViewName;
  week: number;
  status: SyncStatus | null;
  miroVisible: boolean;
  now: number;
}

/** Smalle bovenbalk zoals de macOS-menubalk (32 px, doorschijnend). */
export function createMenubar(fmt: Formatters, handlers: MenubarHandlers) {
  const week = h('span', { class: 'menubar__week' });

  const segments = VIEWS.map(({ id, label }) => {
    const button = h(
      'button',
      { class: 'segmented__item', attrs: { type: 'button', role: 'tab', 'data-view': id } },
      label,
    );
    button.addEventListener('click', () => handlers.onView(id));
    return button;
  });
  const segmented = h(
    'div',
    { class: 'segmented', attrs: { role: 'tablist', 'aria-label': 'Weergave' } },
    ...segments,
  );

  const statusDot = h('span', { class: 'status-dot' });
  const statusText = h('span', { class: 'menubar__status-text' });
  const status = h(
    'span',
    { class: 'menubar__status', attrs: { role: 'status' } },
    statusDot,
    statusText,
  );

  const miroButton = h(
    'button',
    {
      class: 'icon-button',
      attrs: { type: 'button', title: 'Miro tonen/verbergen (Ctrl+M)', 'aria-label': 'Miro' },
    },
    icon('panel-right', 16),
  );
  miroButton.addEventListener('click', handlers.onToggleMiro);

  const clock = h('span', { class: 'menubar__clock' });

  const el = h(
    'header',
    { class: 'menubar glass' },
    h('div', { class: 'menubar__left' }, h('span', { class: 'menubar__app' }, 'Pi Planner'), week),
    h('div', { class: 'menubar__center' }, segmented),
    h('div', { class: 'menubar__right' }, status, miroButton, clock),
  );

  function statusLabel(s: SyncStatus | null): { tone: string; text: string } {
    const last = s?.lastSuccess ? fmt.timeOf(Date.parse(s.lastSuccess)) : null;
    if (!s) return { tone: 'idle', text: '' };
    if (s.state === 'ok') return { tone: 'ok', text: `Bijgewerkt ${last ?? ''}`.trim() };
    if (s.state === 'offline') {
      return { tone: 'offline', text: last ? `Offline – laatst ${last}` : 'Offline' };
    }
    return { tone: 'syncing', text: last ? `Bijgewerkt ${last}` : 'Bijwerken…' };
  }

  function update(state: MenubarState): void {
    week.textContent = `Week ${state.week}`;
    for (const seg of segments) {
      const active = seg.dataset.view === state.view;
      seg.classList.toggle('is-active', active);
      seg.setAttribute('aria-selected', String(active));
    }
    const { tone, text } = statusLabel(state.status);
    statusDot.dataset.tone = tone;
    statusText.textContent = text;
    status.title = state.status?.message ? `Probleem: ${state.status.message}` : '';
    miroButton.classList.toggle('is-active', state.miroVisible);
    miroButton.setAttribute('aria-pressed', String(state.miroVisible));
    clock.textContent = fmt.clock(state.now);
  }

  return { el, update };
}
