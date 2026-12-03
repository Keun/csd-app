import type { Shortcut } from './types';

const MODIFIERS: Record<string, 'control' | 'alt' | 'shift' | 'meta'> = {
  control: 'control',
  ctrl: 'control',
  alt: 'alt',
  option: 'alt',
  shift: 'shift',
  super: 'meta',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
};

const NAMED_KEYS = [
  'Space',
  'Tab',
  'Backspace',
  'Delete',
  'Insert',
  'Return',
  'Enter',
  'Up',
  'Down',
  'Left',
  'Right',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Escape',
  'Esc',
  'Plus',
  'PrintScreen',
];

/** Sneltoetsen die de app zelf al gebruikt (SPEC: overige sneltoetsen). */
const RESERVED = ['Control+M', 'Control+R', 'Control+Shift+R', 'Control+W', 'Alt+F4'];

function normalizeKey(raw: string): string | null {
  if (/^[a-z0-9]$/i.test(raw)) return raw.toUpperCase();
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(raw)) return raw.toUpperCase();
  if (/^[`\-=[\]\\;',./]$/.test(raw)) return raw;
  const named = NAMED_KEYS.find((k) => k.toLowerCase() === raw.toLowerCase());
  if (!named) return null;
  if (named === 'Esc') return 'Escape';
  if (named === 'Return') return 'Enter';
  return named;
}

export type ParseResult = { ok: true; shortcut: Shortcut } | { ok: false; message: string };

/**
 * Leest een sneltoets in Electron-notatie. Eis uit de SPEC: Ctrl of Alt moet
 * erin zitten, zodat je hem niet per ongeluk indrukt.
 */
export function parseShortcut(input: string): ParseResult {
  const parts = input
    .split('+')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  // "Control+Plus" mag; een losse "+" als toets schrijf je in Electron als "Plus".
  if (parts.length === 0) return { ok: false, message: 'is leeg.' };

  const mods = { control: false, alt: false, shift: false, meta: false };
  let key: string | null = null;
  for (const part of parts) {
    const mod = MODIFIERS[part.toLowerCase()];
    if (mod) {
      mods[mod] = true;
      continue;
    }
    if (key !== null) return { ok: false, message: `bevat meer dan één gewone toets ("${part}").` };
    key = normalizeKey(part);
    if (key === null) return { ok: false, message: `kent de toets "${part}" niet.` };
  }
  if (key === null) return { ok: false, message: 'mist een gewone toets, bijv. "Control+Alt+Q".' };
  if (!mods.control && !mods.alt) {
    return {
      ok: false,
      message: 'moet Ctrl of Alt bevatten, zodat je hem niet per ongeluk indrukt.',
    };
  }
  if (key === 'Escape') {
    return { ok: false, message: 'mag Esc niet gebruiken; Esc blijft vrij voor Miro.' };
  }

  const accelerator = [
    mods.control && 'Control',
    mods.alt && 'Alt',
    mods.shift && 'Shift',
    mods.meta && 'Super',
    key,
  ]
    .filter(Boolean)
    .join('+');

  if (RESERVED.includes(accelerator)) {
    return { ok: false, message: `"${accelerator}" is al in gebruik door de app.` };
  }
  return { ok: true, shortcut: { ...mods, key, accelerator } };
}
