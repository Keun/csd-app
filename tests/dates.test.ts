import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  assignLanes,
  eventSpan,
  eventsByDay,
  Formatters,
  isMultiDay,
  isoWeek,
  monthGrid,
  weekday,
} from '../src/renderer/dates';
import type { CalendarEvent } from '../src/shared/types';

const TZ = 'Europe/Amsterdam';
const fmt = new Formatters(TZ, 'nl-NL');

function ev(partial: Partial<CalendarEvent> & Pick<CalendarEvent, 'start' | 'end'>): CalendarEvent {
  return {
    id: partial.title ?? partial.start,
    calendarIndex: 0,
    title: 'Test',
    allDay: false,
    color: '#0A84FF',
    ...partial,
  };
}

describe('kalenderrekenwerk', () => {
  it('berekent ISO-weeknummers, ook rond de jaargrens', () => {
    expect(isoWeek('2026-12-03')).toBe(49);
    expect(isoWeek('2026-01-01')).toBe(1);
    expect(isoWeek('2027-01-01')).toBe(53); // 2026 heeft 53 weken
    expect(isoWeek('2027-01-04')).toBe(1);
    expect(isoWeek('2025-12-29')).toBe(1); // hoort bij week 1 van 2026
  });

  it('begint weken op maandag', () => {
    expect(weekday('2026-12-07')).toBe(0);
    expect(weekday('2026-12-06')).toBe(6);
  });

  it('maakt een maandraster van 6 weken vanaf maandag', () => {
    const grid = monthGrid(2026, 2);
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe('2026-01-26');
    expect(grid).toContain('2026-02-28');
  });

  it('telt dagen en maanden op over grenzen heen', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30'); // zomertijd maakt niet uit
    expect(addMonths(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(addMonths(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
  });
});

describe('afspraken over dagen', () => {
  const vakantie = ev({ title: 'Vakantie', allDay: true, start: '2026-07-20', end: '2026-07-25' });
  const avond = ev({ start: '2026-12-04T21:00:00.000Z', end: '2026-12-05T00:30:00.000Z' });
  const totMiddernacht = ev({ start: '2026-12-04T19:00:00.000Z', end: '2026-12-04T23:00:00.000Z' });
  const weekend = ev({ start: '2026-12-04T17:00:00.000Z', end: '2026-12-06T15:00:00.000Z' });

  it('behandelt DTEND van hele dagen als exclusief', () => {
    expect(eventSpan(vakantie, TZ)).toEqual({ first: '2026-07-20', last: '2026-07-24' });
  });

  it('rekent tijden om naar de lokale dag', () => {
    // 21:00–00:30 UTC = 22:00–01:30 Amsterdam: twee dagen
    expect(eventSpan(avond, TZ)).toEqual({ first: '2026-12-04', last: '2026-12-05' });
    // eindigt precies om 00:00 lokaal: telt niet op de volgende dag
    expect(eventSpan(totMiddernacht, TZ)).toEqual({ first: '2026-12-04', last: '2026-12-04' });
  });

  it('toont een balk voor meerdaagse afspraken, maar niet voor een avondje', () => {
    expect(isMultiDay(vakantie, TZ)).toBe(true);
    expect(isMultiDay(weekend, TZ)).toBe(true);
    expect(isMultiDay(avond, TZ)).toBe(false);
  });

  it('zet meerdaagse afspraken op elke dag, binnen het venster', () => {
    const map = eventsByDay([vakantie], TZ, '2026-07-22', '2026-07-31');
    expect([...map.keys()]).toEqual(['2026-07-22', '2026-07-23', '2026-07-24']);
  });

  it('verdeelt overlappende balken over banen', () => {
    const a = ev({ title: 'A', allDay: true, start: '2026-07-01', end: '2026-07-05' });
    const b = ev({ title: 'B', allDay: true, start: '2026-07-03', end: '2026-07-08' });
    const c = ev({ title: 'C', allDay: true, start: '2026-07-06', end: '2026-07-09' });
    const lanes = assignLanes([a, b, c], TZ);
    expect(lanes.map((l) => [l.event.title, l.lane])).toEqual([
      ['A', 0],
      ['B', 1],
      ['C', 0],
    ]);
  });
});

describe('Nederlandse teksten', () => {
  it('formatteert de klok zoals de macOS-menubalk', () => {
    expect(fmt.clock(Date.parse('2026-12-03T13:19:00Z'))).toBe('do 3 dec 14:19');
  });

  it('noemt dagen relatief', () => {
    expect(fmt.relativeDay('2026-12-03', '2026-12-03')).toBe('Vandaag');
    expect(fmt.relativeDay('2026-12-04', '2026-12-03')).toBe('Morgen');
    expect(fmt.relativeDay('2026-12-07', '2026-12-03')).toBe('Maandag 7 december');
    expect(fmt.relativeDay('2027-01-04', '2026-12-03')).toBe('Maandag 4 januari 2027');
  });

  it('geeft maandnamen en weekdagen', () => {
    expect(fmt.month(12)).toBe('December');
    expect(fmt.weekdayInitials()).toEqual(['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo']);
  });

  it('beschrijft tijden van afspraken', () => {
    const vakantie = ev({ allDay: true, start: '2026-07-20', end: '2026-07-25' });
    const call = ev({ start: '2026-12-03T08:00:00.000Z', end: '2026-12-03T09:30:00.000Z' });
    const weekend = ev({ start: '2026-12-04T17:00:00.000Z', end: '2026-12-06T15:00:00.000Z' });
    expect(fmt.eventTime(call)).toBe('09:00 – 10:30');
    expect(fmt.eventTime(vakantie)).toBe('20 jul – 24 jul');
    expect(fmt.eventTime(vakantie, '2026-07-21')).toBe('Hele dag');
    expect(fmt.eventTime(weekend, '2026-12-04')).toBe('Vanaf 18:00');
    expect(fmt.eventTime(weekend, '2026-12-05')).toBe('Hele dag');
    expect(fmt.eventTime(weekend, '2026-12-06')).toBe('Tot 16:00');
  });

  it('gebruikt de tijdzone uit de config voor "vandaag"', () => {
    // 23:30 UTC op 3 december is al 4 december in Amsterdam
    expect(fmt.today(Date.parse('2026-12-03T23:30:00Z'))).toBe('2026-12-04');
  });
});
