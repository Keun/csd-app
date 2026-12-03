import type { CalendarEvent } from '../shared/types';

// Datumrekenen voor de UI. Dagen zijn sleutels "JJJJ-MM-DD" in de tijdzone uit
// de config; rekenen gebeurt met UTC-datums, zodat de systeemtijdzone niet
// uitmaakt. Nooit new Date(string) op iCal-tijden: de afspraken zijn al
// genormaliseerd (ISO-UTC of datumsleutel).

export type DateKey = string;

const pad = (n: number) => String(n).padStart(2, '0');

export function makeKey(year: number, month: number, day: number): DateKey {
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function parseKey(key: DateKey): { year: number; month: number; day: number } {
  const [year = 1970, month = 1, day = 1] = key.split('-').map(Number);
  return { year, month, day };
}

function keyToUtc(key: DateKey): Date {
  const { year, month, day } = parseKey(key);
  return new Date(Date.UTC(year, month - 1, day));
}

export function addDays(key: DateKey, days: number): DateKey {
  const d = keyToUtc(key);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonths(year: number, month: number, delta: number) {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 0 = maandag … 6 = zondag. */
export function weekday(key: DateKey): number {
  return (keyToUtc(key).getUTCDay() + 6) % 7;
}

export function isWeekend(key: DateKey): boolean {
  return weekday(key) >= 5;
}

/** ISO-weeknummer (week met de eerste donderdag is week 1). */
export function isoWeek(key: DateKey): number {
  const d = keyToUtc(key);
  d.setUTCDate(d.getUTCDate() + 3 - weekday(key)); // donderdag van deze week
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() + 3 - ((firstThursday.getUTCDay() + 6) % 7));
  return 1 + Math.round((d.getTime() - firstThursday.getTime()) / (7 * 86_400_000));
}

/** De 6 weken (42 dagen) die een maandkaart toont, beginnend op maandag. */
export function monthGrid(year: number, month: number): DateKey[] {
  const first = makeKey(year, month, 1);
  const start = addDays(first, -weekday(first));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

const keyFormatters = new Map<string, Intl.DateTimeFormat>();

/** Datumsleutel van een tijdstip in een tijdzone. */
export function zonedKey(ms: number, timezone: string): DateKey {
  let fmt = keyFormatters.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    keyFormatters.set(timezone, fmt);
  }
  return fmt.format(ms);
}

export interface Span {
  /** Eerste dag. */
  first: DateKey;
  /** Laatste dag (inclusief). */
  last: DateKey;
}

/** Dagen die een afspraak raakt, in de tijdzone uit de config. */
export function eventSpan(event: CalendarEvent, timezone: string): Span {
  if (event.allDay) {
    const last = addDays(event.end, -1);
    return { first: event.start, last: last < event.start ? event.start : last };
  }
  const start = Date.parse(event.start);
  const end = Date.parse(event.end);
  const first = zonedKey(start, timezone);
  // Eindigt om 00:00? Dan telt die dag niet mee (eind is exclusief).
  const last = end > start ? zonedKey(end - 1, timezone) : first;
  return { first, last };
}

/**
 * Meerdaags = balk in de jaarweergave: hele-dag over meer dagen, of een
 * afspraak met tijd die minstens 24 uur duurt.
 */
export function isMultiDay(event: CalendarEvent, timezone: string): boolean {
  const span = eventSpan(event, timezone);
  if (span.first === span.last) return false;
  return event.allDay || Date.parse(event.end) - Date.parse(event.start) >= 86_400_000;
}

/** Afspraken per dag (een meerdaagse afspraak staat op elke dag), binnen [from, to]. */
export function eventsByDay(
  events: CalendarEvent[],
  timezone: string,
  from: DateKey,
  to: DateKey,
): Map<DateKey, CalendarEvent[]> {
  const map = new Map<DateKey, CalendarEvent[]>();
  for (const event of events) {
    const span = eventSpan(event, timezone);
    if (span.last < from || span.first > to) continue;
    let day = span.first < from ? from : span.first;
    const last = span.last > to ? to : span.last;
    while (day <= last) {
      const list = map.get(day);
      if (list) list.push(event);
      else map.set(day, [event]);
      day = addDays(day, 1);
    }
  }
  return map;
}

export interface Lane {
  event: CalendarEvent;
  lane: number;
  first: DateKey;
  last: DateKey;
}

/** Verdeelt meerdaagse afspraken over banen, zodat balken elkaar niet overlappen. */
export function assignLanes(events: CalendarEvent[], timezone: string): Lane[] {
  const spans = events
    .filter((e) => isMultiDay(e, timezone))
    .map((event) => ({ event, ...eventSpan(event, timezone) }))
    .sort((a, b) => a.first.localeCompare(b.first) || b.last.localeCompare(a.last));
  const laneEnds: DateKey[] = [];
  return spans.map((s) => {
    let lane = laneEnds.findIndex((end) => end < s.first);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = s.last;
    return { ...s, lane };
  });
}

export function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase('nl-NL') + text.slice(1);
}

export class Formatters {
  readonly timezone: string;
  readonly locale: string;
  private readonly time: Intl.DateTimeFormat;
  private readonly clockParts: Intl.DateTimeFormat;
  private readonly longDay: Intl.DateTimeFormat;
  private readonly longDayYear: Intl.DateTimeFormat;
  private readonly shortDay: Intl.DateTimeFormat;
  private readonly monthName: Intl.DateTimeFormat;
  private readonly weekdayShort: Intl.DateTimeFormat;

  constructor(timezone: string, locale: string) {
    this.timezone = timezone;
    this.locale = locale;
    this.time = new Intl.DateTimeFormat(locale, {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    this.clockParts = new Intl.DateTimeFormat(locale, {
      timeZone: timezone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
    // Datumsleutels zijn al lokaal: formatteren in UTC voorkomt verschuiving.
    this.longDay = new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
    this.longDayYear = new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    this.shortDay = new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'short',
    });
    this.monthName = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'long' });
    this.weekdayShort = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short' });
  }

  today(now = Date.now()): DateKey {
    return zonedKey(now, this.timezone);
  }

  /** "14:05" */
  timeOf(ms: number): string {
    return this.time.format(ms);
  }

  /** "do 3 dec 14:19" (zoals de macOS-menubalk). */
  clock(now = Date.now()): string {
    const parts = this.clockParts.formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${get('weekday').replace('.', '')} ${get('day')} ${get('month').replace('.', '')} ${this.timeOf(now)}`;
  }

  /** "Maandag 7 december" (met jaartal als dat afwijkt van `relativeTo`). */
  longDate(key: DateKey, relativeTo?: DateKey): string {
    const d = keyToUtc(key);
    const withYear = relativeTo !== undefined && relativeTo.slice(0, 4) !== key.slice(0, 4);
    return capitalize((withYear ? this.longDayYear : this.longDay).format(d));
  }

  /** "Vandaag", "Morgen" of "Maandag 7 december". */
  relativeDay(key: DateKey, today: DateKey): string {
    if (key === today) return 'Vandaag';
    if (key === addDays(today, 1)) return 'Morgen';
    if (key === addDays(today, -1)) return 'Gisteren';
    return this.longDate(key, today);
  }

  /** "20 jul" */
  shortDate(key: DateKey): string {
    return this.shortDay.format(keyToUtc(key)).replace('.', '');
  }

  /** "December" */
  month(month: number): string {
    return capitalize(this.monthName.format(new Date(Date.UTC(2026, month - 1, 1))));
  }

  /** ["ma", "di", …, "zo"] */
  weekdayInitials(): string[] {
    // 5 januari 2026 is een maandag.
    return Array.from({ length: 7 }, (_, i) =>
      this.weekdayShort.format(new Date(Date.UTC(2026, 0, 5 + i))).replace('.', ''),
    );
  }

  /**
   * Tijdsaanduiding van een afspraak, gezien vanaf dag `day`:
   * "Hele dag", "09:00 – 10:00", "Vanaf 18:00", "Tot 16:00", "20 jul – 24 jul".
   */
  eventTime(event: CalendarEvent, day?: DateKey): string {
    const span = eventSpan(event, this.timezone);
    if (event.allDay) {
      if (span.first === span.last) return 'Hele dag';
      return day ? 'Hele dag' : `${this.shortDate(span.first)} – ${this.shortDate(span.last)}`;
    }
    const start = this.timeOf(Date.parse(event.start));
    const end = this.timeOf(Date.parse(event.end));
    if (span.first === span.last) return event.start === event.end ? start : `${start} – ${end}`;
    if (!day) {
      return `${this.shortDate(span.first)} ${start} – ${this.shortDate(span.last)} ${end}`;
    }
    if (day === span.first) return `Vanaf ${start}`;
    if (day === span.last) return `Tot ${end}`;
    return 'Hele dag';
  }
}
