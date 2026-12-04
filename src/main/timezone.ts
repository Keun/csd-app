// Omrekenen tussen wandkloktijd in een IANA-tijdzone en UTC, via Intl (geen
// tijdzonebibliotheek nodig). Klopt ook rond zomer- en wintertijd.

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** Verschil (ms) tussen de wandkloktijd in `tz` en UTC op tijdstip `utcMs`. */
export function zoneOffset(utcMs: number, tz: string): number {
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

/** Wandkloktijd (maand 1–12) in `tz` → UTC-milliseconden. */
export function wallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  tz: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const first = guess - zoneOffset(guess, tz);
  return guess - zoneOffset(first, tz);
}

/** Begin van een datum "JJJJ-MM-DD" (middernacht in `tz`) in UTC-ms. */
export function dateKeyStartUtc(key: string, tz: string): number {
  const [y = 1970, m = 1, d = 1] = key.split('-').map(Number);
  return wallClockToUtc(y, m, d, 0, 0, 0, tz);
}
