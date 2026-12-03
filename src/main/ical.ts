import { createRequire } from 'node:module';
import type ICALModule from 'ical.js' with { 'resolution-mode': 'import' };
import type { CalendarEvent } from '../shared/types';

// ical.js levert een CommonJS-build (dist/ical.es5.cjs) via de "require"-
// conditie; de types zijn ESM. Daarom: types importeren, module via require.
const ICAL = createRequire(__filename)('ical.js') as typeof ICALModule;

// Pure iCal-verwerking: parsen, herhalingen uitklappen en normaliseren naar
// CalendarEvent. Geen Electron, geen netwerk: volledig testbaar met fixtures.
// Regel uit de SPEC: nooit new Date(string) op iCal-tijden.

type IcalTime = InstanceType<typeof ICAL.Time>;
type IcalEvent = InstanceType<typeof ICAL.Event>;
type IcalComponent = InstanceType<typeof ICAL.Component>;

export interface Range {
  /** Inclusief, UTC-milliseconden. */
  start: number;
  /** Exclusief, UTC-milliseconden. */
  end: number;
}

export interface ParseOptions {
  calendarIndex: number;
  color: string;
  /** Tijdzone voor "zwevende" tijden en onbekende TZID's (config.timezone). */
  timezone: string;
  range: Range;
}

/** Veelgebruikte Windows-tijdzonenamen (Outlook/Exchange) → IANA. */
const WINDOWS_ZONES: Record<string, string> = {
  'W. Europe Standard Time': 'Europe/Amsterdam',
  'Romance Standard Time': 'Europe/Paris',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'FLE Standard Time': 'Europe/Helsinki',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'Pacific Standard Time': 'America/Los_Angeles',
  UTC: 'UTC',
  'Coordinated Universal Time': 'UTC',
};

function isIanaZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Zet een TZID om naar een IANA-naam die Intl kent, of null. */
export function resolveTzid(tzid: string | null | undefined): string | null {
  if (!tzid) return null;
  const cleaned = tzid.replace(/^\/+/, '').replace(/^"|"$/g, '');
  if (WINDOWS_ZONES[cleaned]) return WINDOWS_ZONES[cleaned];
  return isIanaZone(cleaned) ? cleaned : null;
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** Verschil (ms) tussen de wandkloktijd in `tz` en UTC op tijdstip `utcMs`. */
function zoneOffset(utcMs: number, tz: string): number {
  let fmt = offsetFormatters.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    offsetFormatters.set(tz, fmt);
  }
  const p: Record<string, number> = {};
  for (const part of fmt.formatToParts(utcMs)) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(
    p.year ?? 1970,
    (p.month ?? 1) - 1,
    p.day ?? 1,
    p.hour ?? 0,
    p.minute ?? 0,
    p.second ?? 0,
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Wandkloktijd in een IANA-zone → UTC-milliseconden (ook rond zomertijd). */
export function wallTimeToUtc(t: IcalTime, tz: string): number {
  const guess = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
  const first = guess - zoneOffset(guess, tz);
  const second = guess - zoneOffset(first, tz);
  return second;
}

function hasRealZone(t: IcalTime): boolean {
  const zone = t.zone;
  if (!zone) return false;
  if (zone.tzid === 'UTC') return true;
  if (zone.tzid === 'floating') return false;
  return Boolean(zone.component);
}

function toUtcMs(t: IcalTime, fallbackTz: string): number {
  return hasRealZone(t) ? t.toUnixTime() * 1000 : wallTimeToUtc(t, fallbackTz);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function toDateString(t: IcalTime): string {
  return `${t.year}-${pad(t.month)}-${pad(t.day)}`;
}

/** Datum "JJJJ-MM-DD" + n dagen. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days));
  return dt.toISOString().slice(0, 10);
}

/** Begin van een datum in UTC-ms, als wandklok-middernacht in `tz`. */
function dateStartUtc(date: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const t = ICAL.Time.fromData({ year: y ?? 1970, month: m ?? 1, day: d ?? 1, isDate: false });
  return wallTimeToUtc(t, tz);
}

function textProp(event: IcalEvent, name: string): string | undefined {
  const v: unknown = event.component.getFirstPropertyValue(name);
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isCancelled(event: IcalEvent): boolean {
  const status: unknown = event.component.getFirstPropertyValue('status');
  return typeof status === 'string' && status.toUpperCase() === 'CANCELLED';
}

interface Occurrence {
  event: IcalEvent;
  start: IcalTime;
  end: IcalTime | null;
  recurrenceKey: string;
}

/** Bouwt één CalendarEvent, of null als het buiten het bereik valt. */
function normalize(occ: Occurrence, uid: string, fallbackTz: string, opts: ParseOptions) {
  const { event, start } = occ;
  if (isCancelled(event)) return null;
  const allDay = start.isDate;

  let startStr: string;
  let endStr: string;
  let startMs: number;
  let endMs: number;

  if (allDay) {
    startStr = toDateString(start);
    // DTEND is exclusief; zonder DTEND duurt een hele-dag-afspraak één dag.
    endStr = occ.end ? toDateString(occ.end) : addDays(startStr, 1);
    if (endStr <= startStr) endStr = addDays(startStr, 1);
    startMs = dateStartUtc(startStr, opts.timezone);
    endMs = dateStartUtc(endStr, opts.timezone);
  } else {
    startMs = toUtcMs(start, fallbackTz);
    endMs = occ.end ? toUtcMs(occ.end, fallbackTz) : startMs;
    if (endMs < startMs) endMs = startMs;
    startStr = new Date(startMs).toISOString();
    endStr = new Date(endMs).toISOString();
  }

  // Overlap met het bereik; afspraken zonder duur tellen op hun starttijd.
  const overlaps =
    endMs > startMs
      ? startMs < opts.range.end && endMs > opts.range.start
      : startMs >= opts.range.start && startMs < opts.range.end;
  if (!overlaps) return null;

  const result: CalendarEvent & { sortKey: number } = {
    id: `${opts.calendarIndex}:${uid}:${occ.recurrenceKey}`,
    calendarIndex: opts.calendarIndex,
    title: textProp(event, 'summary') ?? '(Geen titel)',
    start: startStr,
    end: endStr,
    allDay,
    color: opts.color,
    sortKey: startMs,
  };
  const location = textProp(event, 'location');
  const description = textProp(event, 'description');
  if (location) result.location = location;
  if (description) result.description = description;
  return result;
}

/** Ruim marge zodat verplaatste exemplaren (RECURRENCE-ID) niet wegvallen. */
const EXPANSION_MARGIN_MS = 62 * 24 * 3600 * 1000;
const MAX_OCCURRENCES = 20_000;

function fallbackZoneFor(event: IcalEvent, configTz: string): string {
  const prop = event.component.getFirstProperty('dtstart');
  const tzid = prop?.getParameter('tzid');
  return resolveTzid(typeof tzid === 'string' ? tzid : null) ?? configTz;
}

/**
 * Parseert één iCal-feed en geeft de afspraken die het bereik raken,
 * gesorteerd op start. Herhalingen (RRULE/RDATE), EXDATE en RECURRENCE-ID
 * worden afgehandeld door ical.js.
 */
export function parseCalendar(icsText: string, opts: ParseOptions): CalendarEvent[] {
  const root: IcalComponent = new ICAL.Component(ICAL.parse(icsText));
  const vevents = root.getAllSubcomponents('vevent');

  const masters = new Map<string, IcalEvent>();
  const exceptions: IcalEvent[] = [];
  const singles: IcalEvent[] = [];

  for (const comp of vevents) {
    const event = new ICAL.Event(comp);
    if (!event.startDate) continue;
    if (event.isRecurrenceException()) exceptions.push(event);
    else if (event.isRecurring()) masters.set(event.uid, event);
    else singles.push(event);
  }

  for (const ex of exceptions) {
    const master = masters.get(ex.uid);
    if (master) master.relateException(ex);
    else singles.push(ex); // uitzondering zonder hoofdafspraak: gewoon tonen
  }

  const out: (CalendarEvent & { sortKey: number })[] = [];
  const push = (e: (CalendarEvent & { sortKey: number }) | null) => {
    if (e) out.push(e);
  };

  for (const event of singles) {
    const fallbackTz = fallbackZoneFor(event, opts.timezone);
    const recurrenceKey = event.recurrenceId ? event.recurrenceId.toString() : 'single';
    push(
      normalize(
        { event, start: event.startDate, end: event.endDate ?? null, recurrenceKey },
        event.uid || `noid-${out.length}`,
        fallbackTz,
        opts,
      ),
    );
  }

  for (const [uid, master] of masters) {
    const fallbackTz = fallbackZoneFor(master, opts.timezone);
    const iterator = master.iterator();
    const stopAt = opts.range.end + EXPANSION_MARGIN_MS;
    const beginAt = opts.range.start - EXPANSION_MARGIN_MS;
    let count = 0;
    for (let next = iterator.next(); next; next = iterator.next()) {
      if (++count > MAX_OCCURRENCES) break;
      const nextMs = toUtcMs(next, fallbackTz);
      if (nextMs >= stopAt) break;
      if (nextMs < beginAt) continue;
      const details = master.getOccurrenceDetails(next);
      push(
        normalize(
          {
            event: details.item,
            start: details.startDate,
            end: details.endDate,
            recurrenceKey: details.recurrenceId.toString(),
          },
          uid,
          fallbackTz,
          opts,
        ),
      );
    }
  }

  out.sort((a, b) => a.sortKey - b.sortKey || a.title.localeCompare(b.title));
  return out.map(({ sortKey: _sortKey, ...event }) => event);
}

/** Bereik volgens de SPEC: 1 januari van `year` tot en met 31 maart van het jaar erna. */
export function rangeForYear(year: number, timezone: string): Range {
  return {
    start: dateStartUtc(`${year}-01-01`, timezone),
    end: dateStartUtc(`${year + 1}-04-01`, timezone),
  };
}

/** Startmoment in UTC-ms, ook voor hele-dag-afspraken (middernacht in `timezone`). */
export function startMs(event: CalendarEvent, timezone: string): number {
  return event.allDay ? dateStartUtc(event.start, timezone) : Date.parse(event.start);
}

/** Sorteert afspraken van meerdere agenda's samen op start. */
export function mergeCalendars(lists: CalendarEvent[][], timezone: string): CalendarEvent[] {
  const keyed = lists.flat().map((e) => ({ e, k: startMs(e, timezone) }));
  keyed.sort((a, b) => a.k - b.k || a.e.calendarIndex - b.e.calendarIndex);
  return keyed.map(({ e }) => e);
}
