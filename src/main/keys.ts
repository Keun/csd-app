import type { AppShortcut } from '../shared/types';

// Sneltoetsen die overal moeten werken, ook als Miro de focus heeft. Ze worden
// afgevangen met `before-input-event` op zowel de kalender als de Miro-view.

/** De velden van Electron's `Input` die we nodig hebben. */
export interface KeyInput {
  type: string;
  key: string;
  control: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  isAutoRepeat?: boolean;
}

export function matchShortcut(input: KeyInput): AppShortcut | null {
  if (input.type !== 'keyDown' || input.isAutoRepeat) return null;
  if (!input.control || input.alt || input.meta) return null;
  const key = input.key.toLowerCase();
  if (key === 'm' && !input.shift) return 'toggle-miro';
  if (key === 'r') return input.shift ? 'reload-miro' : 'refresh-calendar';
  return null;
}
