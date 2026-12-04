import type { CalendarEvent } from '../shared/types';
import { wallClockToUtc } from './timezone';
import type { XlsxCell, XlsxSheet } from './xlsx';

// Zet een Excel-jaarplanning (één rij per week, kolommen maandag t/m zondag)
// om naar afspraken. Herkent tijden in de tekst, voegt dezelfde tekst op
// opeenvolgende dagen samen tot één meerdaagse afspraak, en vertaalt de
// celkleuren uit Excel naar vaste systeemkleuren.

export interface PlanningOptions {
  timezone: string;
  calendarIndex: number;
  /** Bestandsnaam, als extra hint voor het schooljaar ("26-27"). */
  fileName?: string;
  /** Voor tests; anders Date.now(). */
  now?: number;
}

export interface PlanningResult {
  events: CalendarEvent[];
  sheetName: string;
  /** Eerste kalenderjaar van het schooljaar, bijv. 2026 voor 26-27. */
  startYear: number;
  warnings: string[];
}

/** Kleur voor cellen zonder vulkleur. */
export const DEFAULT_COLOR = '#007AFF';

/** Systeemkleuren (Apple) waarop Excel-vulkleuren worden afgebeeld. */
const PALETTE: { color: string; hue: number }[] = [
  { color: '#FF3B30', hue: 3 },
  { color: '#FF9500', hue: 35 },
  { color: '#FFCC00', hue: 48 },
  { color: '#34C759', hue: 135 },
  { color: '#00C7BE', hue: 177 },
  { color: '#30B0C7', hue: 190 },
  { color: '#5856D6', hue: 241 },
  { color: '#AF52DE', hue: 286 },
  { color: '#FF2D55', hue: 349 },
  { color: '#A2845E', hue: 34 },
];

const WEEKDAYS = ['maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag', 'zondag'];

// --- Datums ------------------------------------------------------------------

type DateKey = string;
const pad = (n: number) => String(n).padStart(2, '0');
const makeKey = (y: number, m: number, d: number): DateKey => `${y}-${pad(m)}-${pad(d)}`;

function toUtcDate(key: DateKey): Date {
  const [y = 1970, m = 1, d = 1] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function addDays(key: DateKey, days: number): DateKey {
  const d = toUtcDate(key);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = maandag … 6 = zondag */
function weekday(key: DateKey): number {
  return (toUtcDate(key).getUTCDay() + 6) % 7;
}

function isoWeek(key: DateKey): number {
  const d = toUtcDate(key);
  d.setUTCDate(d.getUTCDate() + 3 - weekday(key));
  const jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  jan4.setUTCDate(jan4.getUTCDate() + 3 - ((jan4.getUTCDay() + 6) % 7));
  return 1 + Math.round((d.getTime() - jan4.getTime()) / (7 * 86_400_000));
}

function mondayOfIsoWeek(year: number, week: number): DateKey {
  const jan4 = makeKey(year, 1, 4);
  return addDays(jan4, -weekday(jan4) + (week - 1) * 7);
}

function isValidDate(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Excel-datumgetal → datum (1900-systeem). */
function excelSerialToKey(serial: number): DateKey {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

interface PartialDate {
  day: number;
  month: number;
  year: number | null;
}

function parseDayMonth(text: string): PartialDate | null {
  const m = /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/.exec(text.trim());
  if (!m) return null;
  let year: number | null = m[3] ? Number(m[3]) : null;
  if (year !== null && year < 100) year += 2000;
  return { day: Number(m[1]), month: Number(m[2]), year };
}

/** Schooljaar uit tekst als "Schooljaar 26-27", "2026-2027" of "2026/27". */
export function findStartYear(texts: string[]): number | null {
  for (const text of texts) {
    const long = /(20\d{2})\s*[-/]\s*(?:20)?(\d{2})(?!\d)/.exec(text);
    if (long && (Number(long[1]) + 1) % 100 === Number(long[2])) return Number(long[1]);
    const short = /(?:^|\D)(\d{2})\s*[-/]\s*(\d{2})(?!\d)/.exec(text);
    if (short && (Number(short[1]) + 1) % 100 === Number(short[2])) return 2000 + Number(short[1]);
  }
  return null;
}

// --- Tekst ------------------------------------------------------------------

export interface Item {
  title: string;
  /** "HH:MM", of null voor een hele-dag-item. */
  start: string | null;
  end: string | null;
}

const TIME = String.raw`(\d{1,2})[.:](\d{2})`;
const LEADING_TIME = new RegExp(
  String.raw`^${TIME}(?:\s*(?:-|–|tot)\s*${TIME})?\s*(?:uur\b)?\s*[-:–]?\s*(.+)$`,
  'i',
);
const TRAILING_TIME = new RegExp(
  String.raw`^(.+?)[\s,(]+${TIME}\s*(?:-|–|tot)\s*${TIME}\s*(?:u[a-z]*)?\)?\s*$`,
  'i',
);

function hhmm(h: string | undefined, m: string | undefined): string | null {
  const hour = Number(h);
  const minute = Number(m);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

function tidy(title: string): string {
  const t = title
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[:\s]+$/, '');
  return t.charAt(0).toLocaleUpperCase('nl-NL') + t.slice(1);
}

/** Eén regel tekst → item met (optioneel) tijden. */
export function parseLine(line: string): Item {
  // Meerdere tijdvakken in één regel ("GD1 (10.15-16.15); WDV1 (10.30-16.30)"):
  // geen eenduidige tijd, dus als hele-dag-item met de volledige tekst.
  const timeCount = line.match(/\d{1,2}[.:]\d{2}/g)?.length ?? 0;
  if (timeCount > 2) return { title: tidy(line), start: null, end: null };
  const lead = LEADING_TIME.exec(line);
  if (lead) {
    const start = hhmm(lead[1], lead[2]);
    const end = lead[3] ? hhmm(lead[3], lead[4]) : null;
    if (start) return { title: tidy(lead[5] ?? ''), start, end };
  }
  const trail = TRAILING_TIME.exec(line);
  if (trail) {
    const start = hhmm(trail[2], trail[3]);
    const end = hhmm(trail[4], trail[5]);
    if (start && end) return { title: tidy(trail[1] ?? ''), start, end };
  }
  return { title: tidy(line), start: null, end: null };
}

/** Celtekst → items en opmerkingen ("LET OP: wijziging"). */
export function parseCell(text: string): { items: Item[]; notes: string[] } {
  const normalized = text
    .replace(/\r\n?/g, '\n')
    // "Maastricht12.00 Teamoverleg": tijd vastgeplakt aan een woord → nieuwe regel.
    .replace(/([A-Za-zÀ-ÿ])(\d{1,2}[.:]\d{2}\s)/g, '$1\n$2');
  const items: Item[] = [];
  const notes: string[] = [];
  for (const raw of normalized.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (/^let\s*op\b/i.test(line)) {
      notes.push(tidy(line.replace(/!+/g, '!').toLowerCase()));
      continue;
    }
    // "Vakantie, koningsdag" → twee items, zodat de vakantie doorloopt.
    const vac = /^vakantie\s*,\s*(.+)$/i.exec(line);
    if (vac) {
      items.push({ title: 'Vakantie', start: null, end: null });
      items.push(parseLine(vac[1] ?? ''));
      continue;
    }
    const item = parseLine(line);
    if (item.title) items.push(item);
  }
  return { items, notes };
}

// --- Kleuren ----------------------------------------------------------------

function hueAndStyle(hex: string): { hue: number; saturation: number; lightness: number } {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { hue: 0, saturation: 0, lightness: l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return { hue: h, saturation: s, lightness: l };
}

/** Grijs en wit betekenen "geen kleur". */
function isNeutral(hex: string): boolean {
  const { saturation, lightness } = hueAndStyle(hex);
  return saturation < 0.15 || lightness > 0.97 || lightness < 0.04;
}

/**
 * Wijst elke Excel-vulkleur een eigen systeemkleur toe: de meest gebruikte
 * eerst, steeds de dichtstbijzijnde (op kleurtoon) die nog vrij is.
 */
export function assignColors(fills: Map<string, number>): Map<string, string> {
  const result = new Map<string, string>();
  const free = [...PALETTE];
  const ordered = [...fills.entries()]
    .filter(([hex]) => !isNeutral(hex))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [hex] of ordered) {
    if (free.length === 0) {
      result.set(hex, DEFAULT_COLOR);
      continue;
    }
    const { hue } = hueAndStyle(hex);
    const dist = (h: number) => Math.min(Math.abs(h - hue), 360 - Math.abs(h - hue));
    free.sort((a, b) => dist(a.hue) - dist(b.hue));
    const pick = free.shift();
    if (pick) result.set(hex, pick.color);
  }
  return result;
}

// --- Werkblad → afspraken ------------------------------------------------------

interface Layout {
  sheet: XlsxSheet;
  headerRow: number;
  dayCols: (number | null)[];
  weekCol: number | null;
  dateCol: number | null;
}

function norm(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function findLayout(sheets: XlsxSheet[]): Layout | null {
  for (const sheet of sheets) {
    for (const [rowNr, cols] of [...sheet.rows].sort((a, b) => a[0] - b[0])) {
      const dayCols: (number | null)[] = WEEKDAYS.map(() => null);
      let weekCol: number | null = null;
      let dateCol: number | null = null;
      for (const [col, cell] of cols) {
        const t = norm(cell.text);
        const d = WEEKDAYS.findIndex((w) => t === w || t === w.slice(0, 2) || t === w.slice(0, 3));
        if (d >= 0) dayCols[d] = col;
        else if (t === 'week' || t === 'weeknummer' || t === 'wk') weekCol = col;
        else if (t === 'datum' || t === 'data' || t === 'week van') dateCol = col;
      }
      // Minstens maandag t/m vrijdag.
      if (dayCols.slice(0, 5).every((c) => c !== null)) {
        return { sheet, headerRow: rowNr, dayCols, weekCol, dateCol };
      }
    }
  }
  return null;
}

interface RawItem extends Item {
  date: DateKey;
  /** Laatste dag (inclusief) voor hele-dag-items over meerdere dagen. */
  last: DateKey;
  color: string;
  notes: string[];
}

function cellAt(layout: Layout, row: number, col: number | null): XlsxCell | undefined {
  return col === null ? undefined : layout.sheet.rows.get(row)?.get(col);
}

/** Bepaalt de maandag (en eventueel einddatum) van een weekrij. */
function resolveWeek(
  layout: Layout,
  row: number,
  startYear: number,
  previousMonday: DateKey | null,
): { monday: DateKey; rangeStart: DateKey; rangeEnd: DateKey | null } | null {
  const weekText = cellAt(layout, row, layout.weekCol)?.text.trim() ?? '';
  const week = /^\d{1,2}$/.test(weekText) ? Number(weekText) : null;
  const dateCell = cellAt(layout, row, layout.dateCol);

  let start: DateKey | null = null;
  let end: DateKey | null = null;

  if (dateCell?.number !== null && dateCell?.number !== undefined && dateCell.number > 20000) {
    start = excelSerialToKey(dateCell.number);
  } else if (dateCell?.text) {
    const [a, b] = dateCell.text.split(/\s*(?:t\/m|tm|tot en met|–|-\s(?=\d))\s*/i);
    const from = a ? parseDayMonth(a) : null;
    const to = b ? parseDayMonth(b) : null;
    if (from) {
      // Jaar: expliciet, anders het schooljaar (aug–dec = eerste jaar), getoetst
      // aan het weeknummer. Voorkeur voor het jaar waarin de datum een maandag
      // is: 4 januari valt in 2026 én 2027 in week 1, maar is alleen in 2027
      // een maandag.
      const byMonth = from.month >= 7 ? startYear : startYear + 1;
      const candidates =
        from.year !== null
          ? [from.year]
          : [byMonth, byMonth === startYear ? startYear + 1 : startYear];
      const fits = (y: number) => isValidDate(y, from.month, from.day);
      const weekMatches = (y: number) =>
        week !== null && isoWeek(makeKey(y, from.month, from.day)) === week;
      const isMonday = (y: number) => weekday(makeKey(y, from.month, from.day)) === 0;
      const year =
        candidates.find((y) => fits(y) && weekMatches(y) && isMonday(y)) ??
        candidates.find((y) => fits(y) && weekMatches(y)) ??
        candidates[0] ??
        byMonth;
      if (fits(year)) {
        start = makeKey(year, from.month, from.day);
        if (to) {
          let endYear = to.year ?? year;
          if (!isValidDate(endYear, to.month, to.day)) endYear = year;
          let candidate = makeKey(endYear, to.month, to.day);
          if (candidate < start) candidate = makeKey(endYear + 1, to.month, to.day);
          if (isValidDate(Number(candidate.slice(0, 4)), to.month, to.day)) end = candidate;
        }
      }
    }
  }

  if (!start && week !== null) {
    start = mondayOfIsoWeek(week >= 30 ? startYear : startYear + 1, week);
  }
  if (!start && previousMonday) start = addDays(previousMonday, 7);
  if (!start) return null;

  return { monday: addDays(start, -weekday(start)), rangeStart: start, rangeEnd: end };
}

function itemKey(item: { title: string; color: string }): string {
  return `${item.color}|${item.title.toLowerCase().replace(/\s+/g, '')}`;
}

/**
 * Voegt hele-dag-items met dezelfde tekst en kleur op opeenvolgende dagen
 * samen. Een weekend ertussen (zonder dat item) mag: vakanties lopen door.
 */
function mergeSpans(items: RawItem[]): RawItem[] {
  const allDay = items.filter((i) => i.start === null).sort((a, b) => a.date.localeCompare(b.date));
  const timed = items.filter((i) => i.start !== null);
  const open = new Map<string, RawItem>();
  const merged: RawItem[] = [];

  for (const item of allDay) {
    const key = itemKey(item);
    const current = open.get(key);
    if (current) {
      let gapOk = item.date <= addDays(current.last, 1);
      if (!gapOk) {
        // Alleen zaterdag/zondag ertussen?
        gapOk = true;
        for (let d = addDays(current.last, 1); d < item.date; d = addDays(d, 1)) {
          if (weekday(d) < 5) {
            gapOk = false;
            break;
          }
        }
      }
      if (gapOk) {
        if (item.last > current.last) current.last = item.last;
        for (const n of item.notes) if (!current.notes.includes(n)) current.notes.push(n);
        continue;
      }
    }
    const copy = { ...item, notes: [...item.notes] };
    open.set(key, copy);
    merged.push(copy);
  }
  return [...merged, ...timed];
}

/** Leest de jaarplanning uit de werkbladen van een Excel-bestand. */
export function parseJaarplanning(sheets: XlsxSheet[], opts: PlanningOptions): PlanningResult {
  const layout = findLayout(sheets);
  if (!layout) {
    throw new Error(
      'Geen jaarplanning gevonden: er is geen kopregel met Maandag t/m Vrijdag in het bestand.',
    );
  }
  const warnings: string[] = [];

  // Schooljaar: uit de tekst boven de kopregel, de bladnaam of de bestandsnaam.
  const headTexts: string[] = [];
  for (const [rowNr, cols] of layout.sheet.rows) {
    if (rowNr < layout.headerRow) for (const c of cols.values()) headTexts.push(c.text);
  }
  headTexts.push(layout.sheet.name.replace(/_(\d{2})(\d{2})$/, ' $1-$2'), opts.fileName ?? '');
  const now = new Date(opts.now ?? Date.now());
  const fallbackYear = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const startYear = findStartYear(headTexts) ?? fallbackYear;

  // Kleuren: tellen hoe vaak elke vulkleur in de dagkolommen voorkomt.
  const fillCounts = new Map<string, number>();
  for (const [rowNr, cols] of layout.sheet.rows) {
    if (rowNr <= layout.headerRow) continue;
    for (const col of layout.dayCols) {
      const cell = col === null ? undefined : cols.get(col);
      if (cell?.fill && cell.text.trim()) {
        fillCounts.set(cell.fill, (fillCounts.get(cell.fill) ?? 0) + 1);
      }
    }
  }
  const colorMap = assignColors(fillCounts);
  const colorOf = (cell: XlsxCell) => (cell.fill && colorMap.get(cell.fill)) || DEFAULT_COLOR;

  const raw: RawItem[] = [];
  let previousMonday: DateKey | null = null;
  const rowNrs = [...layout.sheet.rows.keys()]
    .filter((r) => r > layout.headerRow)
    .sort((a, b) => a - b);

  for (const row of rowNrs) {
    const dayCells = layout.dayCols.map((col) => cellAt(layout, row, col));
    if (!dayCells.some((c) => c?.text.trim())) continue;

    const week = resolveWeek(layout, row, startYear, previousMonday);
    if (!week) {
      warnings.push(`Rij ${row}: geen datum of weeknummer gevonden; overgeslagen.`);
      continue;
    }
    previousMonday = week.monday;

    // Een rij die meerdere weken beslaat (bijv. "17-07 t/m 23-08") met overal
    // dezelfde tekst wordt één afspraak over die hele periode.
    const filled = dayCells.filter((c): c is XlsxCell => Boolean(c?.text.trim()));
    const sameText = filled.every((c) => norm(c.text) === norm(filled[0]?.text ?? ''));
    const spansWeeks =
      week.rangeEnd !== null &&
      (toUtcDate(week.rangeEnd).getTime() - toUtcDate(week.rangeStart).getTime()) / 86_400_000 > 7;
    if (spansWeeks && sameText && filled[0] && week.rangeEnd) {
      const { items, notes } = parseCell(filled[0].text);
      for (const item of items) {
        raw.push({
          ...item,
          date: week.rangeStart,
          last: week.rangeEnd,
          color: colorOf(filled[0]),
          notes,
        });
      }
      continue;
    }

    dayCells.forEach((cell, i) => {
      if (!cell?.text.trim()) return;
      const date = addDays(week.monday, i);
      const { items, notes } = parseCell(cell.text);
      for (const item of items) {
        raw.push({ ...item, date, last: date, color: colorOf(cell), notes });
      }
    });
  }

  const events: (CalendarEvent & { sortKey: number })[] = [];
  const seen = new Map<string, number>();
  for (const item of mergeSpans(raw)) {
    const base = `${opts.calendarIndex}:xlsx:${item.date}:${itemKey(item)}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const id = n === 0 ? base : `${base}:${n}`;
    const description = item.notes.length > 0 ? item.notes.join('\n') : undefined;

    let event: CalendarEvent;
    if (item.start === null) {
      event = {
        id,
        calendarIndex: opts.calendarIndex,
        title: item.title,
        start: item.date,
        end: addDays(item.last, 1),
        allDay: true,
        color: item.color,
      };
    } else {
      const [y = 1970, m = 1, d = 1] = item.date.split('-').map(Number);
      const [sh = 0, sm = 0] = item.start.split(':').map(Number);
      const startMs = wallClockToUtc(y, m, d, sh, sm, 0, opts.timezone);
      let endMs = startMs;
      if (item.end) {
        const [eh = 0, em = 0] = item.end.split(':').map(Number);
        endMs = wallClockToUtc(y, m, d, eh, em, 0, opts.timezone);
        if (endMs < startMs) endMs = startMs;
      }
      event = {
        id,
        calendarIndex: opts.calendarIndex,
        title: item.title,
        start: new Date(startMs).toISOString(),
        end: new Date(endMs).toISOString(),
        allDay: false,
        color: item.color,
      };
    }
    if (description) event.description = description;
    const sortKey =
      item.start === null
        ? wallClockToUtc(...dateParts(item.date), 0, 0, 0, opts.timezone)
        : Date.parse(event.start);
    events.push({ ...event, sortKey });
  }

  // Op start; bij gelijke start eerst hele-dag-afspraken.
  events.sort(
    (a, b) =>
      a.sortKey - b.sortKey ||
      Number(b.allDay) - Number(a.allDay) ||
      a.title.localeCompare(b.title),
  );
  return {
    events: events.map(({ sortKey: _sortKey, ...e }) => e),
    sheetName: layout.sheet.name,
    startYear,
    warnings,
  };
}

function dateParts(key: DateKey): [number, number, number] {
  const [y = 1970, m = 1, d = 1] = key.split('-').map(Number);
  return [y, m, d];
}
