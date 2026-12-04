import type { AppShortcut, Shortcut } from '../shared/types';

// Sneltoetsen die overal moeten werken, ook als Miro de focus heeft. Ze worden
// afgevangen met `before-input-event` op zowel de kalender als de Miro-view.
// Esc wordt nooit afgevangen: die blijft voor Miro (selectie opheffen) en voor
// de sheets en dialogen in de kalender.

/** De velden van Electron's `Input` die we nodig hebben. */
export interface KeyInput {
  type: string;
  key: string;
  /** Fysieke toets, bijv. "KeyQ" (onafhankelijk van Alt-tekens op de Mac). */
  code?: string;
  control: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  isAutoRepeat?: boolean;
}

export interface KeyOptions {
  /** De instelbare sneltoets voor het afsluitvenster (shutdownShortcut). */
  shutdown: Shortcut;
  isDev: boolean;
  /** Kioskmodus: Alt+F4 en Ctrl+W doen niets. */
  kiosk: boolean;
}

/** Electron-notatie → `Input.key` voor benoemde toetsen. */
const NAMED_INPUT_KEYS: Record<string, string[]> = {
  Space: [' '],
  Up: ['ArrowUp'],
  Down: ['ArrowDown'],
  Left: ['ArrowLeft'],
  Right: ['ArrowRight'],
  Plus: ['+'],
};

/** Hoort deze toetsaanslag bij de hoofdtoets van de sneltoets? */
export function keyMatches(shortcutKey: string, input: KeyInput): boolean {
  if (/^[A-Z]$/.test(shortcutKey)) {
    return input.code === `Key${shortcutKey}` || input.key.toUpperCase() === shortcutKey;
  }
  if (/^[0-9]$/.test(shortcutKey)) {
    return input.code === `Digit${shortcutKey}` || input.key === shortcutKey;
  }
  const names = NAMED_INPUT_KEYS[shortcutKey] ?? [shortcutKey];
  return names.some((n) => n.toLowerCase() === input.key.toLowerCase());
}

function sameModifiers(s: Shortcut, input: KeyInput): boolean {
  return (
    s.control === input.control &&
    s.alt === input.alt &&
    s.shift === input.shift &&
    s.meta === input.meta
  );
}

export function matchShortcut(input: KeyInput, options: KeyOptions): AppShortcut | null {
  if (input.type !== 'keyDown') return null;
  if (sameModifiers(options.shutdown, input) && keyMatches(options.shutdown.key, input)) {
    return input.isAutoRepeat ? 'blocked' : 'shutdown-dialog';
  }
  const plain = !input.control && !input.alt && !input.shift && !input.meta;
  if (input.key === 'F12' && plain) return options.isDev ? 'devtools' : null;
  if (options.kiosk) {
    if (input.key === 'F4' && input.alt && !input.control) return 'blocked';
    if (input.control && !input.alt && input.key.toLowerCase() === 'w') return 'blocked';
  }
  if (input.isAutoRepeat) return null;
  if (!input.control || input.alt || input.meta) return null;
  const key = input.key.toLowerCase();
  if (key === 'm' && !input.shift) return 'toggle-miro';
  if (key === 'r') return input.shift ? 'reload-miro' : 'refresh-calendar';
  return null;
}
