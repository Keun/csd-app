import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { parseShortcut } from '../shared/shortcut';
import type { Config, ConfigError, PublicConfig } from '../shared/types';

// Let op: foutmeldingen noemen nooit de inhoud van links (geheime iCal-URL).

export const DEFAULTS = {
  refreshMinutes: 5,
  timezone: 'Europe/Amsterdam',
  locale: 'nl-NL',
  miroWidthPercent: 50,
  miroVisibleOnStart: true,
  shutdownShortcut: 'Control+Alt+Q',
  theme: 'auto',
  calendarColors: ['#0A84FF', '#FF9F0A', '#30D158'],
  reduceEffects: 'auto',
} as const;

const KNOWN_FIELDS = [
  'agendaFolder',
  'icalUrls',
  'refreshMinutes',
  'timezone',
  'locale',
  'miroBoardUrl',
  'miroWidthPercent',
  'miroVisibleOnStart',
  'shutdownShortcut',
  'theme',
  'calendarColors',
  'reduceEffects',
];

export type ValidationResult = { ok: true; config: Config } | { ok: false; errors: ConfigError[] };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j] ?? 0;
      const cost = a[i - 1]?.toLowerCase() === b[j - 1]?.toLowerCase() ? 0 : 1;
      row[j] = Math.min((row[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, prev + cost);
      prev = tmp;
    }
  }
  return row[b.length] ?? 0;
}

function suggest(field: string): string {
  let best: string | null = null;
  let bestDist = 4;
  for (const known of KNOWN_FIELDS) {
    const d = levenshtein(field, known);
    if (d < bestDist) {
      best = known;
      bestDist = d;
    }
  }
  return best ? ` Bedoel je "${best}"?` : '';
}

/** webcal:// → https://; geeft null bij een ongeldige link. */
export function normalizeIcalUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/^webcals?:\/\//i, 'https://');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return url.toString();
}

function isPlaceholder(url: string): boolean {
  return url.includes('...') || url.includes('%E2%80%A6') || /XXXXXXXX/.test(url);
}

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function isValidLocale(locale: string): boolean {
  try {
    return Intl.getCanonicalLocales(locale).length === 1;
  } catch {
    return false;
  }
}

function isMiroBoardUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const hostOk = url.hostname === 'miro.com' || url.hostname.endsWith('.miro.com');
  const pathOk = /^\/app\/(board|live-embed)\/[^/]+/.test(url.pathname);
  return url.protocol === 'https:' && hostOk && pathOk;
}

/** Valideert de ruwe inhoud van config.json; verzamelt alle fouten tegelijk. */
export function validateConfig(raw: unknown): ValidationResult {
  const errors: ConfigError[] = [];
  const err = (field: string | null, message: string) => errors.push({ field, message });

  if (!isRecord(raw)) {
    return {
      ok: false,
      errors: [{ field: null, message: 'Het bestand moet één JSON-object zijn: { ... }.' }],
    };
  }

  for (const key of Object.keys(raw)) {
    if (!KNOWN_FIELDS.includes(key)) err(key, `Onbekend veld.${suggest(key)}`);
  }

  // agendaFolder: map met de Excel-jaarplanning (wordt bewaakt op nieuwe versies).
  let agendaFolder: string | null = null;
  if (raw.agendaFolder !== undefined && raw.agendaFolder !== null) {
    if (typeof raw.agendaFolder !== 'string' || raw.agendaFolder.trim() === '') {
      err('agendaFolder', 'Moet het pad van een map zijn, bijv. "~/Jaarplanning".');
    } else {
      agendaFolder = raw.agendaFolder.trim();
    }
  }

  // icalUrls: optioneel (mag leeg zijn als agendaFolder is ingevuld).
  const icalUrls: string[] = [];
  const rawUrls = raw.icalUrls;
  if (rawUrls !== undefined && !Array.isArray(rawUrls)) {
    err('icalUrls', 'Moet een lijst zijn, bijv. ["https://…/basic.ics"] of [].');
  } else if (Array.isArray(rawUrls)) {
    rawUrls.forEach((u: unknown, i) => {
      const field = `icalUrls[${i}]`;
      if (typeof u !== 'string') return err(field, 'Moet tekst zijn.');
      const url = normalizeIcalUrl(u);
      if (!url) return err(field, 'Is geen geldige link. Gebruik https:// of webcal://.');
      if (isPlaceholder(url)) {
        return err(field, 'Is nog de voorbeeldlink. Vul je eigen geheime iCal-adres in.');
      }
      icalUrls.push(url);
    });
  }
  const hasIcalErrors = errors.some((e) => e.field?.startsWith('icalUrls'));
  if (agendaFolder === null && icalUrls.length === 0 && !hasIcalErrors) {
    err(
      'agendaFolder',
      'Ontbreekt. Vul de map met de Excel-jaarplanning in (of een iCal-link bij icalUrls).',
    );
  }

  // miroBoardUrl (optioneel): leeg, null of weggelaten = geen Miro-paneel.
  let miroBoardUrl: string | null = null;
  if (
    raw.miroBoardUrl === undefined ||
    raw.miroBoardUrl === null ||
    (typeof raw.miroBoardUrl === 'string' && raw.miroBoardUrl.trim() === '')
  ) {
    miroBoardUrl = null;
  } else if (typeof raw.miroBoardUrl !== 'string' || !isMiroBoardUrl(raw.miroBoardUrl.trim())) {
    err('miroBoardUrl', 'Moet een Miro-bordlink zijn: https://miro.com/app/board/…');
  } else if (isPlaceholder(raw.miroBoardUrl)) {
    err('miroBoardUrl', 'Is nog de voorbeeldlink. Vul de link naar je eigen Miro-bord in.');
  } else {
    miroBoardUrl = raw.miroBoardUrl.trim();
  }

  const int = (field: string, min: number, max: number, fallback: number): number => {
    const v = raw[field];
    if (v === undefined) return fallback;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
      err(field, `Moet een heel getal van ${min} tot en met ${max} zijn.`);
      return fallback;
    }
    return v;
  };
  const refreshMinutes = int('refreshMinutes', 1, 1440, DEFAULTS.refreshMinutes);
  const miroWidthPercent = int('miroWidthPercent', 20, 80, DEFAULTS.miroWidthPercent);

  let timezone: string = DEFAULTS.timezone;
  if (raw.timezone !== undefined) {
    if (typeof raw.timezone !== 'string' || !isValidTimezone(raw.timezone)) {
      err('timezone', 'Onbekende tijdzone. Gebruik bijv. "Europe/Amsterdam".');
    } else timezone = raw.timezone;
  }

  let locale: string = DEFAULTS.locale;
  if (raw.locale !== undefined) {
    if (typeof raw.locale !== 'string' || !isValidLocale(raw.locale)) {
      err('locale', 'Onbekende taalcode. Gebruik bijv. "nl-NL".');
    } else locale = raw.locale;
  }

  let miroVisibleOnStart: boolean = DEFAULTS.miroVisibleOnStart;
  if (raw.miroVisibleOnStart !== undefined) {
    if (typeof raw.miroVisibleOnStart !== 'boolean') {
      err('miroVisibleOnStart', 'Moet true of false zijn.');
    } else miroVisibleOnStart = raw.miroVisibleOnStart;
  }

  let shortcutInput: unknown = raw.shutdownShortcut ?? DEFAULTS.shutdownShortcut;
  if (typeof shortcutInput !== 'string') {
    err('shutdownShortcut', 'Moet tekst zijn, bijv. "Control+Alt+Q".');
    shortcutInput = DEFAULTS.shutdownShortcut;
  }
  const parsed = parseShortcut(shortcutInput as string);
  if (!parsed.ok) err('shutdownShortcut', `De sneltoets ${parsed.message}`);
  const fallbackShortcut = parseShortcut(DEFAULTS.shutdownShortcut);
  if (!fallbackShortcut.ok) throw new Error('Standaardsneltoets ongeldig');
  const shutdownShortcut = parsed.ok ? parsed.shortcut : fallbackShortcut.shortcut;

  let theme: Config['theme'] = DEFAULTS.theme;
  if (raw.theme !== undefined) {
    if (raw.theme !== 'auto' && raw.theme !== 'light' && raw.theme !== 'dark') {
      err('theme', 'Kies "auto", "light" of "dark".');
    } else theme = raw.theme;
  }

  let calendarColors: string[] = [...DEFAULTS.calendarColors];
  if (raw.calendarColors !== undefined) {
    const c = raw.calendarColors;
    if (!Array.isArray(c) || c.length === 0) {
      err('calendarColors', 'Moet een lijst met kleuren zijn, bijv. ["#0A84FF"].');
    } else {
      const bad = c.findIndex((x: unknown) => typeof x !== 'string' || !/^#[0-9a-f]{6}$/i.test(x));
      if (bad >= 0) err(`calendarColors[${bad}]`, 'Moet een kleur zijn als "#0A84FF".');
      else calendarColors = (c as string[]).map((x) => x.toUpperCase());
    }
  }

  let reduceEffects: Config['reduceEffects'] = DEFAULTS.reduceEffects;
  if (raw.reduceEffects !== undefined) {
    if (raw.reduceEffects !== 'auto' && typeof raw.reduceEffects !== 'boolean') {
      err('reduceEffects', 'Kies "auto", true of false.');
    } else reduceEffects = raw.reduceEffects;
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    config: {
      agendaFolder,
      icalUrls,
      refreshMinutes,
      timezone,
      locale,
      miroBoardUrl,
      miroWidthPercent,
      miroVisibleOnStart,
      shutdownShortcut,
      theme,
      calendarColors,
      reduceEffects,
    },
  };
}

/** Regel en kolom (vanaf 1) bij een tekenpositie. */
function lineAndColumn(text: string, position: number): { line: number; column: number } {
  const before = text.slice(0, position).split('\n');
  return { line: before.length, column: (before.at(-1)?.length ?? 0) + 1 };
}

/** Leest en valideert een config-bestand. Gooit nooit; fouten zijn leesbaar. */
export function loadConfigFile(path: string): ValidationResult {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    const message =
      code === 'ENOENT'
        ? 'Het bestand bestaat niet.'
        : `Het bestand kan niet gelezen worden (${code ?? 'onbekende fout'}).`;
    return { ok: false, errors: [{ field: null, message }] };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (e) {
    const match = /position (\d+)/.exec((e as Error).message);
    const where = match
      ? (() => {
          const { line, column } = lineAndColumn(text, Number(match[1]));
          return ` (regel ${line}, kolom ${column})`;
        })()
      : '';
    return {
      ok: false,
      errors: [
        {
          field: null,
          message: `Geen geldige JSON${where}. Let op komma's, aanhalingstekens en haakjes.`,
        },
      ],
    };
  }
  const result = validateConfig(raw);
  if (result.ok && result.config.agendaFolder) {
    result.config.agendaFolder = resolveFolder(result.config.agendaFolder, dirname(path));
  }
  return result;
}

/** "~/map" → thuismap; een relatief pad geldt vanaf de map van config.json. */
export function resolveFolder(folder: string, baseDir: string): string {
  if (folder === '~' || folder.startsWith('~/')) return join(homedir(), folder.slice(1));
  return isAbsolute(folder) ? folder : resolve(baseDir, folder);
}

/** Maakt config.json aan uit het voorbeeld als die nog niet bestaat. */
export function ensureConfigFile(path: string, examplePath: string): void {
  if (existsSync(path)) return;
  mkdirSync(dirname(path), { recursive: true });
  copyFileSync(examplePath, path);
}

/** Het deel van de config dat naar de renderer mag (zonder links). */
export function toPublicConfig(config: Config): PublicConfig {
  return {
    calendarCount: config.icalUrls.length + (config.agendaFolder ? 1 : 0),
    agendaFolder: config.agendaFolder,
    refreshMinutes: config.refreshMinutes,
    timezone: config.timezone,
    locale: config.locale,
    miroEnabled: config.miroBoardUrl !== null,
    miroWidthPercent: config.miroWidthPercent,
    miroVisibleOnStart: config.miroVisibleOnStart,
    shutdownShortcut: config.shutdownShortcut.accelerator,
    theme: config.theme,
    calendarColors: config.calendarColors,
    reduceEffects: config.reduceEffects,
  };
}
