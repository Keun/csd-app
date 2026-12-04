import { describe, expect, it } from 'vitest';
import {
  assignColors,
  DEFAULT_COLOR,
  findStartYear,
  parseCell,
  parseJaarplanning,
  parseLine,
} from '../src/main/jaarplanning';
import { readXlsx } from '../src/main/xlsx';
import type { CalendarEvent } from '../src/shared/types';
import { makeXlsx, type TestSheet } from './helpers/make-xlsx';

const TZ = 'Europe/Amsterdam';
const YELLOW = 1;
const NAVY = 2;
const GREEN = 3;
const GRAY = 4;
const FILLS = [{ rgb: 'FFFF00' }, { rgb: '215C98' }, { rgb: '92D050' }, { rgb: 'F2F2F2' }];

const HEADER = {
  A: 'Week',
  B: 'Datum',
  C: 'Periode',
  D: 'Maandag',
  E: 'Dinsdag',
  F: 'Woensdag',
  G: 'Donderdag ',
  H: 'Vrijdag',
  I: { text: 'Zaterdag ', fill: GRAY },
  J: { text: 'Zondag ', fill: GRAY },
};
const vak = { text: 'Vakantie', fill: YELLOW };

const SHEET: TestSheet = {
  name: 'Jaarplanning_2627',
  rows: {
    1: { A: 'Schooljaar 26-27 Test' },
    3: HEADER,
    4: { A: '34', B: '17-07 t/m 23-08', D: vak, E: vak, F: vak, G: vak, H: vak, I: { fill: GRAY } },
    5: {
      A: '35',
      B: '24-08 t/m 30-08',
      D: vak,
      E: vak,
      F: vak,
      G: {
        text: 'Werkdag docenten, geen onderwijs \r\nTeam Startoverleg\r\n16.00 Opening Studiejaar',
        fill: NAVY,
      },
      H: { text: 'Werkdag docenten, geen onderwijs', fill: NAVY },
    },
    6: {
      A: '36',
      B: '31-08 t/m 06-09',
      C: '1.1',
      D: 'Introductie Jaar 2 Maastricht12.00 Teamoverleg',
      E: 'introductie',
    },
    7: {
      A: '47',
      B: '16-11 t/m 22-11',
      D: { text: 'LET OP: WIJZIGING!!!!\n15.00 - 17.30 teamtijd per profiel', fill: GREEN },
      G: 'Open avond GLU 18.00-21.00 uue',
      I: { text: 'Sinterklaasfeest GLU 10.00-12.00 uur', fill: GRAY },
    },
    8: {
      A: '52',
      B: '21-12 t/m 27-12',
      D: vak,
      E: vak,
      F: vak,
      G: vak,
      H: { text: 'Vakantie, 1e kerstdag', fill: YELLOW },
    },
    9: {
      A: '53',
      B: '28-12 t/m 03-01',
      D: vak,
      E: vak,
      F: vak,
      G: vak,
      H: { text: 'Vakantie, nieuwjaarsdag', fill: YELLOW },
    },
    10: {
      A: '1',
      B: '04-01 t/m 10-01',
      D: '15.00 - 16.30 Resultaatoverleg',
      G: 'Tweede Kamer: GD1 (10.15- 16.15); WDV1 (10.30 - 16.30)',
    },
    11: { A: '28', B: '12-07 t/m 18-07', D: 'Laatste week' },
    12: { D: vak, E: vak, F: vak, G: vak, H: vak },
  },
};

function parse(sheet: TestSheet = SHEET, fileName = 'Jaarplanning.xlsx') {
  return parseJaarplanning(readXlsx(makeXlsx([sheet], FILLS)), {
    timezone: TZ,
    calendarIndex: 0,
    fileName,
    now: Date.parse('2026-12-04T12:00:00Z'),
  });
}

const ams = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
const local = (e: CalendarEvent) =>
  e.allDay
    ? `${e.start} → ${e.end}`
    : `${ams.format(Date.parse(e.start))} – ${ams.format(Date.parse(e.end)).slice(11)}`;
const find = (events: CalendarEvent[], title: string) => events.filter((e) => e.title === title);

describe('regels en tijden', () => {
  it.each([
    ['15.00 - 16.30 Teamoverleg', { title: 'Teamoverleg', start: '15:00', end: '16:30' }],
    ['15.00 -16.30 Teamoverleg', { title: 'Teamoverleg', start: '15:00', end: '16:30' }],
    ['16.00-17.00 Retrospective', { title: 'Retrospective', start: '16:00', end: '17:00' }],
    ['15.00 student/klasoverleg', { title: 'Student/klasoverleg', start: '15:00', end: null }],
    ['9.00 - 16.00 Team Studiedag', { title: 'Team Studiedag', start: '09:00', end: '16:00' }],
    ['Open avond GLU 18.00-21.00 uur', { title: 'Open avond GLU', start: '18:00', end: '21:00' }],
    ['Open avond GLU 18.00-21.00 uue', { title: 'Open avond GLU', start: '18:00', end: '21:00' }],
    ['GLUren 12.00-14.00', { title: 'GLUren', start: '12:00', end: '14:00' }],
    ['Herexamen PvB', { title: 'Herexamen PvB', start: null, end: null }],
    ['introductie', { title: 'Introductie', start: null, end: null }],
    [
      'GD1 (10.15- 16.15); WDV1 (10.30 - 16.30)',
      { title: 'GD1 (10.15- 16.15); WDV1 (10.30 - 16.30)', start: null, end: null },
    ],
  ])('%s', (line, expected) => {
    expect(parseLine(line)).toEqual(expected);
  });

  it('splitst cellen in regels, maakt opmerkingen van "LET OP" en splitst "Vakantie, …"', () => {
    expect(
      parseCell('LET OP: WIJZIGING!!!!\r\n15.00 teamtijd\r\n\r\nVakantie, koningsdag'),
    ).toEqual({
      items: [
        { title: 'Teamtijd', start: '15:00', end: null },
        { title: 'Vakantie', start: null, end: null },
        { title: 'Koningsdag', start: null, end: null },
      ],
      notes: ['Let op: wijziging!'],
    });
  });

  it('haalt een vastgeplakte tijd los van de tekst ervoor', () => {
    expect(parseCell('Jaar 2 Maastricht12.00 Teamoverleg').items).toEqual([
      { title: 'Jaar 2 Maastricht', start: null, end: null },
      { title: 'Teamoverleg', start: '12:00', end: null },
    ]);
  });

  it('vindt het schooljaar', () => {
    expect(findStartYear(['Schooljaar 26-27 CSD'])).toBe(2026);
    expect(findStartYear(['Jaarplanning 2027-2028'])).toBe(2027);
    expect(findStartYear(['Planning 2026/27'])).toBe(2026);
    expect(findStartYear(['Blok 12-14'])).toBeNull();
  });
});

describe('kleuren', () => {
  it('wijst de vaakst gebruikte vulkleur eerst toe, steeds een vrije systeemkleur', () => {
    const map = assignColors(
      new Map([
        ['#FFFF00', 40],
        ['#FFC000', 3],
        ['#F2F2F2', 99],
        ['#DCEAF7', 25],
        ['#215C98', 7],
      ]),
    );
    expect(map.get('#FFFF00')).toBe('#FFCC00'); // geel
    expect(map.get('#FFC000')).toBe('#FF9500'); // geel is bezet → oranje
    expect(map.has('#F2F2F2')).toBe(false); // grijs = geen kleur
    expect(new Set(map.values()).size).toBe(map.size);
    expect([...map.values()]).not.toContain(DEFAULT_COLOR);
  });
});

describe('parseJaarplanning', () => {
  const result = parse();
  const events = result.events;

  it('vindt blad, kopregel en schooljaar', () => {
    expect(result.sheetName).toBe('Jaarplanning_2627');
    expect(result.startYear).toBe(2026);
    expect(result.warnings).toEqual([]);
  });

  it('maakt van een rij over meerdere weken één vakantie en voegt de week erna samen', () => {
    const vakanties = find(events, 'Vakantie').map(local);
    expect(vakanties[0]).toBe('2026-07-17 → 2026-08-27'); // 17 jul t/m 26 aug
  });

  it('laat vakanties doorlopen over het weekend en de jaarwisseling', () => {
    expect(find(events, 'Vakantie').map(local)).toContain('2026-12-21 → 2027-01-02');
    expect(find(events, '1e kerstdag').map(local)).toEqual(['2026-12-25 → 2026-12-26']);
    expect(find(events, 'Nieuwjaarsdag').map(local)).toEqual(['2027-01-01 → 2027-01-02']);
  });

  it('kiest het juiste jaar voor januari (4-01 is in 2027 een maandag)', () => {
    expect(find(events, 'Resultaatoverleg').map(local)).toEqual(['2027-01-04 15:00 – 16:30']);
  });

  it('leidt een rij zonder datum af uit de week ervoor', () => {
    expect(find(events, 'Vakantie').map(local).at(-1)).toBe('2027-07-19 → 2027-07-24');
  });

  it('leest tijden in Nederlandse tijd, ook in het weekend', () => {
    expect(find(events, 'Opening Studiejaar').map(local)).toEqual(['2026-08-27 16:00 – 16:00']);
    expect(find(events, 'Open avond GLU').map(local)).toEqual(['2026-11-19 18:00 – 21:00']);
    expect(find(events, 'Sinterklaasfeest GLU').map(local)).toEqual(['2026-11-21 10:00 – 12:00']);
    expect(find(events, 'Teamoverleg').map(local)).toEqual(['2026-08-31 12:00 – 12:00']);
  });

  it('voegt dezelfde tekst op opeenvolgende dagen samen (hoofdletters maken niet uit)', () => {
    expect(find(events, 'Werkdag docenten, geen onderwijs').map(local)).toEqual([
      '2026-08-27 → 2026-08-29',
    ]);
    expect(find(events, 'Introductie Jaar 2 Maastricht').map(local)).toEqual([
      '2026-08-31 → 2026-09-01',
    ]);
    expect(find(events, 'Introductie').map(local)).toEqual(['2026-09-01 → 2026-09-02']);
  });

  it('neemt "LET OP" mee als opmerking bij de afspraken uit die cel', () => {
    expect(find(events, 'Teamtijd per profiel')[0]?.description).toBe('Let op: wijziging!');
  });

  it('houdt een regel met meerdere tijdvakken als hele dag met volledige tekst', () => {
    const e = events.find((x) => x.title.startsWith('Tweede Kamer'));
    expect(e && local(e)).toBe('2027-01-07 → 2027-01-08');
  });

  it('kleurt naar de vulkleur uit Excel; zonder vulkleur blauw', () => {
    const color = (title: string) => find(events, title)[0]?.color;
    expect(color('Vakantie')).toBe('#FFCC00');
    expect(color('Werkdag docenten, geen onderwijs')).not.toBe(DEFAULT_COLOR);
    expect(color('Open avond GLU')).toBe(DEFAULT_COLOR);
    expect(color('Sinterklaasfeest GLU')).toBe(DEFAULT_COLOR); // grijs weekendvak = geen kleur
  });

  it('geeft unieke, stabiele id’s en sorteert op start', () => {
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
    expect(parse().events.map((e) => e.id)).toEqual(events.map((e) => e.id));
    const keys = events.map((e) =>
      e.allDay ? `${e.start}T00` : ams.format(Date.parse(e.start)).replace(' ', 'T'),
    );
    expect(keys).toEqual([...keys].sort());
  });

  it('kan een Excel-datum (getal) in de datumkolom lezen', () => {
    const serial = (Date.UTC(2026, 7, 31) - Date.UTC(1899, 11, 30)) / 86_400_000;
    const sheet: TestSheet = {
      name: 'Planning',
      rows: { 1: HEADER, 2: { A: '36', B: { number: serial }, E: 'Dinsdagding' } },
    };
    expect(parse(sheet).events.map(local)).toEqual(['2026-09-01 → 2026-09-02']);
  });

  it('gebruikt het weeknummer als de datum ontbreekt', () => {
    const sheet: TestSheet = {
      name: 'P',
      rows: { 1: { A: 'Planning 2026-2027' }, 2: HEADER, 3: { A: '2', D: 'Start' } },
    };
    expect(parse(sheet).events.map(local)).toEqual(['2027-01-11 → 2027-01-12']);
  });

  it('meldt duidelijk als er geen jaarplanning in het bestand staat', () => {
    expect(() => parse({ name: 'Leeg', rows: { 1: { A: 'Iets anders' } } })).toThrow(
      /Geen jaarplanning gevonden/,
    );
  });
});
