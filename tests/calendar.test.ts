import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseCalendar, rangeForYear, resolveTzid } from '../src/main/ical';
import {
  CalendarService,
  contentHash,
  RETRY_DELAYS_MS,
  type CacheFile,
  type CalendarDeps,
} from '../src/main/calendar';
import type { CalendarEvent } from '../src/shared/types';

const TZ = 'Europe/Amsterdam';
const fixture = (name: string) => readFileSync(resolve(__dirname, 'fixtures', name), 'utf8');

function parse(name: string, year = 2026): CalendarEvent[] {
  return parseCalendar(fixture(name), {
    calendarIndex: 0,
    color: '#0A84FF',
    timezone: TZ,
    range: rangeForYear(year, TZ),
  });
}

const amsFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
/** UTC-ISO → "JJJJ-MM-DD UU:MM" in Amsterdamse tijd. */
const ams = (iso: string) => amsFormat.format(new Date(iso));

describe('bereik', () => {
  it('loopt van 1 januari tot en met 31 maart van het jaar erna (Amsterdamse tijd)', () => {
    const r = rangeForYear(2026, TZ);
    expect(new Date(r.start).toISOString()).toBe('2025-12-31T23:00:00.000Z');
    expect(new Date(r.end).toISOString()).toBe('2027-03-31T22:00:00.000Z');
  });
});

describe('wekelijkse herhaling met EXDATE', () => {
  const events = parse('weekly-exdate.ics');

  it('slaat de uitgesloten datum over (COUNT telt die wel mee)', () => {
    expect(events.map((e) => ams(e.start))).toEqual([
      '2026-01-05 09:00',
      '2026-01-12 09:00',
      '2026-01-26 09:00',
      '2026-02-02 09:00',
      '2026-02-09 09:00',
    ]);
  });

  it('normaliseert naar CalendarEvent', () => {
    expect(events[0]).toEqual({
      id: expect.stringMatching(/^0:weekly-standup@test:/),
      calendarIndex: 0,
      title: 'Weekstart',
      start: '2026-01-05T08:00:00.000Z',
      end: '2026-01-05T08:30:00.000Z',
      allDay: false,
      location: 'Kantoor',
      color: '#0A84FF',
    });
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
  });
});

describe('verplaatst exemplaar (RECURRENCE-ID)', () => {
  const events = parse('recurrence-id.ics');

  it('toont het verplaatste exemplaar op de nieuwe tijd en laat geannuleerde weg', () => {
    expect(events.map((e) => [ams(e.start), ams(e.end), e.title, e.location])).toEqual([
      ['2026-02-03 10:00', '2026-02-03 11:00', 'Teamoverleg', undefined],
      ['2026-02-11 14:00', '2026-02-11 15:30', 'Teamoverleg (verplaatst)', 'Zaal 2'],
      ['2026-02-24 10:00', '2026-02-24 11:00', 'Teamoverleg', undefined],
    ]);
  });
});

describe('hele-dag-afspraken', () => {
  const events = parse('allday.ics');
  const byTitle = (t: string) => events.filter((e) => e.title === t);

  it('behandelt DTEND als exclusief, over meerdere dagen', () => {
    expect(byTitle('Zomervakantie')).toMatchObject([
      { allDay: true, start: '2026-07-20', end: '2026-07-25' },
    ]);
  });

  it('duurt één dag zonder DTEND', () => {
    expect(byTitle('Koningsdag')).toMatchObject([{ start: '2026-04-27', end: '2026-04-28' }]);
  });

  it('neemt afspraken over de jaargrens mee', () => {
    expect(byTitle('Jaarwisseling')).toMatchObject([{ start: '2026-12-31', end: '2027-01-02' }]);
  });

  it('klapt jaarlijkse herhalingen uit tot en met 31 maart van het jaar erna', () => {
    expect(byTitle('Verjaardag Sam').map((e) => e.start)).toEqual(['2026-03-14', '2027-03-14']);
  });

  it('sorteert op start', () => {
    const starts = events.map((e) => e.start);
    expect(starts).toEqual([...starts].sort());
  });
});

describe('tijdzones', () => {
  const events = parse('timezones.ics');
  const get = (title: string) => {
    const e = events.find((x) => x.title === title);
    if (!e) throw new Error(`niet gevonden: ${title}`);
    return e;
  };

  it('rekent een afspraak in New York om (VS al zomertijd, NL nog niet)', () => {
    expect(get('Call met New York').start).toBe('2026-03-10T13:00:00.000Z');
    expect(ams(get('Call met New York').start)).toBe('2026-03-10 14:00');
  });

  it('verwerkt UTC-tijden', () => {
    expect(ams(get('UTC-afspraak').start)).toBe('2026-06-15 14:00');
  });

  it('kent Windows-tijdzonenamen van Outlook zonder VTIMEZONE', () => {
    expect(ams(get('Outlook zonder VTIMEZONE').start)).toBe('2026-07-01 09:00');
  });

  it('gebruikt een IANA-TZID ook zonder VTIMEZONE, met DURATION', () => {
    const e = get('Tokio zonder VTIMEZONE');
    expect([e.start, e.end]).toEqual(['2026-08-01T00:00:00.000Z', '2026-08-01T01:00:00.000Z']);
  });

  it('interpreteert zwevende tijden in de tijdzone uit de config', () => {
    expect(ams(get('Zwevende tijd').start)).toBe('2026-01-15 08:30');
  });

  it('herkent tijdzonenamen', () => {
    expect(resolveTzid('W. Europe Standard Time')).toBe('Europe/Amsterdam');
    expect(resolveTzid('/Europe/Amsterdam')).toBe('Europe/Amsterdam');
    expect(resolveTzid('Nergens/Niets')).toBeNull();
  });
});

describe('zomer- en wintertijd (29 maart en 25 oktober 2026)', () => {
  const events = parse('dst.ics');

  it('houdt een dagelijkse afspraak op 09:00 lokale tijd rond 29 maart', () => {
    const lente = events.filter((e) => e.title === 'Ochtendcheck lente');
    expect(lente.map((e) => ams(e.start))).toEqual([
      '2026-03-27 09:00',
      '2026-03-28 09:00',
      '2026-03-29 09:00',
      '2026-03-30 09:00',
      '2026-03-31 09:00',
    ]);
    expect(lente.map((e) => e.start.slice(11, 16))).toEqual([
      '08:00',
      '08:00',
      '07:00',
      '07:00',
      '07:00',
    ]);
  });

  it('houdt een dagelijkse afspraak op 09:00 lokale tijd rond 25 oktober', () => {
    const herfst = events.filter((e) => e.title === 'Ochtendcheck herfst');
    expect(herfst.map((e) => ams(e.start))).toEqual([
      '2026-10-23 09:00',
      '2026-10-24 09:00',
      '2026-10-25 09:00',
      '2026-10-26 09:00',
      '2026-10-27 09:00',
    ]);
    expect(herfst.map((e) => e.start.slice(11, 16))).toEqual([
      '07:00',
      '07:00',
      '08:00',
      '08:00',
      '08:00',
    ]);
  });

  it('berekent de echte duur over de klokwissel (01:00–04:00 = 2 uur)', () => {
    const e = events.find((x) => x.title === 'Nachtdienst over de klokwissel');
    expect(e && [e.start, e.end]).toEqual(['2026-03-29T00:00:00.000Z', '2026-03-29T02:00:00.000Z']);
  });
});

describe('echte feeds', () => {
  it('verwerkt CRLF, gevouwen regels en escapes', () => {
    const [e] = parse('crlf-folded.ics');
    expect(e?.title).toBe(
      'Een hele lange titel die over meerdere regels is gevouwen zoals Google dat doet',
    );
    expect(e?.description).toBe('Regel een\nRegel twee, met komma');
  });

  it('laat afspraken buiten het bereik weg', () => {
    expect(parse('weekly-exdate.ics', 2028)).toEqual([]);
  });
});

describe('contentHash', () => {
  it('negeert DTSTAMP (verandert bij Google bij elke download)', () => {
    const a = 'BEGIN:VEVENT\nDTSTAMP:20260101T000000Z\nSUMMARY:A\nEND:VEVENT';
    const b = a.replace('20260101T000000Z', '20261203T141900Z');
    expect(contentHash([a])).toBe(contentHash([b]));
    expect(contentHash([a])).not.toBe(contentHash([a.replace('SUMMARY:A', 'SUMMARY:B')]));
  });
});

describe('CalendarService', () => {
  const URL_A = 'https://example.org/geheim-a/basic.ics';
  const URL_B = 'https://example.org/geheim-b/basic.ics';
  const ics = fixture('weekly-exdate.ics');

  let cache: CacheFile | null;
  let logs: string[];
  let fetchText: ReturnType<typeof vi.fn<(url: string) => Promise<string>>>;

  function makeService(refreshMinutes = 5, urls = [URL_A]) {
    const deps: CalendarDeps = {
      fetchText: (url) => fetchText(url),
      readCache: () => cache,
      writeCache: (c) => {
        cache = c;
      },
      now: () => Date.now(),
      log: (m) => logs.push(m),
    };
    return new CalendarService(
      { icalUrls: urls, refreshMinutes, timezone: TZ, calendarColors: ['#0A84FF', '#FF9F0A'] },
      deps,
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T13:05:00Z'));
    cache = null;
    logs = [];
    fetchText = vi.fn(async () => ics);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('synchroniseert direct bij start en daarna precies elke 5 minuten', async () => {
    const service = makeService();
    service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchText).toHaveBeenCalledTimes(1);
    expect(service.getStatus()).toEqual({ state: 'ok', lastSuccess: '2026-12-03T13:05:00.000Z' });
    expect(service.getNextSyncAt()).toBe(Date.now() + 5 * 60_000);

    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
    expect(fetchText).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchText).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(fetchText).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(1);
    service.stop();
  });

  it('gebruikt refreshMinutes uit de config', async () => {
    const service = makeService(2);
    service.start();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(fetchText).toHaveBeenCalledTimes(2);
    service.stop();
  });

  it('meldt alleen een update als de inhoud echt verandert', async () => {
    const service = makeService();
    const updates: number[] = [];
    service.onEventsUpdated((r) => updates.push(r));
    service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(updates).toEqual([1]);

    // Alleen DTSTAMP anders: geen update (geen knipperend scherm).
    fetchText.mockResolvedValue(
      ics.replaceAll('DTSTAMP:20260101T000000Z', 'DTSTAMP:20261203T131000Z'),
    );
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(updates).toEqual([1]);

    fetchText.mockResolvedValue(ics.replace('SUMMARY:Weekstart', 'SUMMARY:Weekstart (nieuw)'));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(updates).toEqual([1, 2]);
    expect(service.getEvents(2026)[0]?.title).toBe('Weekstart (nieuw)');
    service.stop();
  });

  it('probeert bij een fout opnieuw na 30 s, 60 s en 120 s, daarna weer elke 5 minuten', async () => {
    fetchText.mockRejectedValue(new TypeError('fetch failed'));
    const service = makeService();
    service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchText).toHaveBeenCalledTimes(1);

    const attemptsAfter = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      return fetchText.mock.calls.length;
    };
    expect(RETRY_DELAYS_MS).toEqual([30_000, 60_000, 120_000]);
    expect(await attemptsAfter(30_000)).toBe(2);
    expect(await attemptsAfter(60_000)).toBe(3);
    expect(await attemptsAfter(120_000)).toBe(4);
    expect(await attemptsAfter(5 * 60_000 - 1)).toBe(4);
    expect(await attemptsAfter(1)).toBe(5);

    // Herstel: daarna weer het normale ritme.
    fetchText.mockResolvedValue(ics);
    expect(await attemptsAfter(30_000)).toBe(6);
    expect(service.getStatus().state).toBe('ok');
    expect(await attemptsAfter(5 * 60_000)).toBe(7);
    service.stop();
  });

  it('toont zonder netwerk de laatste cache, met status offline', async () => {
    // Eerste run: ophalen en cachen.
    const first = makeService();
    first.start();
    await vi.advanceTimersByTimeAsync(0);
    first.stop();
    expect(cache?.calendars).toHaveLength(1);
    expect(JSON.stringify(cache)).not.toContain('geheim');

    // Herstart zonder netwerk.
    vi.setSystemTime(new Date('2026-12-03T14:00:00Z'));
    fetchText.mockRejectedValue(new TypeError('fetch failed'));
    const second = makeService();
    const statuses: string[] = [];
    second.onStatus((s) => statuses.push(s.state));
    second.start();
    expect(second.getEvents(2026)).toHaveLength(5); // direct uit de cache
    await vi.advanceTimersByTimeAsync(0);
    expect(second.getStatus()).toEqual({
      state: 'offline',
      lastSuccess: '2026-12-03T13:05:00.000Z',
      message: 'geen verbinding',
    });
    expect(second.getEvents(2026)).toHaveLength(5);
    expect(statuses).toEqual(['syncing', 'syncing', 'offline']);
    second.stop();
  });

  it('houdt bij een gedeeltelijke storing de goede agenda bij en noemt welke faalt', async () => {
    fetchText.mockImplementation(async (url) => {
      if (url === URL_B) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
      return ics;
    });
    const service = makeService(5, [URL_A, URL_B]);
    service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(service.getStatus()).toMatchObject({
      state: 'offline',
      message: 'agenda 2: geen antwoord binnen 20 s',
    });
    expect(service.getEvents(2026)).toHaveLength(5);
    expect(logs.join('\n')).not.toContain('geheim');
    service.stop();
  });

  it('meldt HTTP-fouten zonder de link te noemen', async () => {
    fetchText.mockRejectedValue(new Error('HTTP 404'));
    const service = makeService();
    service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(service.getStatus().message).toBe('HTTP 404');
    expect(logs).toEqual(['Synchronisatie mislukt: HTTP 404']);
    service.stop();
  });

  it('start nooit een tweede synchronisatie of timer tegelijk', async () => {
    let release: (v: string) => void = () => undefined;
    fetchText.mockImplementation(() => new Promise<string>((r) => (release = r)));
    const service = makeService();
    service.start();
    void service.syncNow();
    void service.syncNow();
    service.handleResume();
    expect(fetchText).toHaveBeenCalledTimes(1);
    release(ics);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    service.stop();
  });

  it('loopt niet dubbel na sluimerstand', async () => {
    const service = makeService();
    service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchText).toHaveBeenCalledTimes(1);

    // Sluimerstand van 2 uur: timers hebben stilgestaan, de klok niet.
    vi.setSystemTime(Date.now() + 2 * 3600_000);
    service.handleResume();
    service.handleResume(); // resume kan dubbel binnenkomen
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchText).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);

    // Kort wakker na 1 minuut: niet meteen synchroniseren, wel de rest plannen.
    vi.setSystemTime(Date.now() + 60_000);
    service.handleResume();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchText).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(fetchText).toHaveBeenCalledTimes(3);
    service.stop();
  });
});
