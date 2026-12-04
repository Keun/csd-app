import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ensureConfigFile,
  loadConfigFile,
  normalizeIcalUrl,
  resolveFolder,
  toPublicConfig,
  validateConfig,
} from '../src/main/config';

const ICAL = 'https://example.org/private-abc123/basic.ics';
const MIRO = 'https://miro.com/app/board/uXjVabc123=/';
const minimal = { icalUrls: [ICAL], miroBoardUrl: MIRO };

function fields(raw: unknown): (string | null)[] {
  const r = validateConfig(raw);
  return r.ok ? [] : r.errors.map((e) => e.field);
}

describe('validateConfig', () => {
  it('vult standaardwaarden in bij een minimale config', () => {
    const r = validateConfig(minimal);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config).toMatchObject({
      refreshMinutes: 5,
      timezone: 'Europe/Amsterdam',
      locale: 'nl-NL',
      miroWidthPercent: 50,
      miroVisibleOnStart: true,
      theme: 'auto',
      reduceEffects: 'auto',
      calendarColors: ['#0A84FF', '#FF9F0A', '#30D158'],
    });
    expect(r.config.shutdownShortcut.accelerator).toBe('Control+Alt+Q');
  });

  it('accepteert het volledige voorbeeld uit de SPEC (met echte links)', () => {
    const example = JSON.parse(readFileSync(resolve(__dirname, '../config.example.json'), 'utf8'));
    expect(validateConfig({ ...example, ...minimal }).ok).toBe(true);
  });

  it('zet webcal:// om naar https://', () => {
    const r = validateConfig({ ...minimal, icalUrls: ['webcal://example.org/cal.ics'] });
    expect(r.ok && r.config.icalUrls).toEqual(['https://example.org/cal.ics']);
    expect(normalizeIcalUrl('WEBCALS://x.nl/a.ics')).toBe('https://x.nl/a.ics');
  });

  it('meldt ontbrekende verplichte velden', () => {
    expect(fields({})).toEqual(['agendaFolder']);
  });

  it('herkent de voorbeeldlinks als nog niet ingevuld', () => {
    const r = validateConfig({
      icalUrls: ['https://calendar.google.com/calendar/ical/.../basic.ics'],
      miroBoardUrl: 'https://miro.com/app/board/XXXXXXXX=/',
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.map((e) => e.message).join(' ')).toMatch(/voorbeeldlink/);
    expect(r.errors).toHaveLength(2);
  });

  it('verzamelt alle fouten tegelijk, met veldnaam', () => {
    expect(
      fields({
        icalUrls: [ICAL, 'geen-link', 42],
        miroBoardUrl: 'https://example.com/board',
        refreshMinutes: 0,
        miroWidthPercent: 95,
        timezone: 'Mars/Olympus',
        locale: '!!',
        miroVisibleOnStart: 'ja',
        theme: 'blauw',
        calendarColors: ['#0A84FF', 'rood'],
        reduceEffects: 'soms',
      }),
    ).toEqual([
      'icalUrls[1]',
      'icalUrls[2]',
      'miroBoardUrl',
      'refreshMinutes',
      'miroWidthPercent',
      'timezone',
      'locale',
      'miroVisibleOnStart',
      'theme',
      'calendarColors[1]',
      'reduceEffects',
    ]);
  });

  it('meldt onbekende velden met een suggestie', () => {
    const r = validateConfig({ ...minimal, icalUrl: [ICAL], refreshMinutes: 10 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]).toEqual({
      field: 'icalUrl',
      message: 'Onbekend veld. Bedoel je "icalUrls"?',
    });
  });

  it('weigert sneltoetsen zonder Ctrl of Alt', () => {
    const r = validateConfig({ ...minimal, shutdownShortcut: 'Shift+Q' });
    expect(!r.ok && r.errors[0]?.message).toMatch(/Ctrl of Alt/);
  });

  it('accepteert andere geldige sneltoetsen', () => {
    for (const s of ['Control+Shift+Q', 'Control+Alt+End', 'Ctrl+Alt+Delete', 'Alt+F12']) {
      expect(validateConfig({ ...minimal, shutdownShortcut: s }).ok).toBe(true);
    }
  });

  it('noemt nooit de inhoud van een geheime link in een foutmelding', () => {
    const secret = 'https://calendar.google.com/calendar/ical/geheim123/private-xyz/basic.ics';
    const r = validateConfig({ icalUrls: [secret, 'ftp://geheim456'], miroBoardUrl: 'x' });
    expect(JSON.stringify(r)).not.toMatch(/geheim/);
  });

  it('accepteert ook een live-embed-link van Miro', () => {
    const r = validateConfig({
      ...minimal,
      miroBoardUrl: 'https://miro.com/app/live-embed/uXjVabc=/',
    });
    expect(r.ok).toBe(true);
  });

  it('geeft de renderer geen links mee', () => {
    const r = validateConfig({ ...minimal, icalUrls: [ICAL, ICAL] });
    if (!r.ok) throw new Error('verwacht geldige config');
    const pub = toPublicConfig(r.config);
    expect(pub.calendarCount).toBe(2);
    expect(JSON.stringify(pub)).not.toMatch(/example\.org|miro\.com/);
  });

  it('Miro is optioneel: weggelaten, leeg of null = geen Miro-paneel', () => {
    for (const miroBoardUrl of [undefined, '', '  ', null]) {
      const r = validateConfig({ agendaFolder: '~/Jaarplanning', miroBoardUrl });
      if (!r.ok) throw new Error(JSON.stringify(r.errors));
      expect(r.config.miroBoardUrl).toBeNull();
      expect(toPublicConfig(r.config).miroEnabled).toBe(false);
    }
    const met = validateConfig({ agendaFolder: '~/Jaarplanning', miroBoardUrl: MIRO });
    expect(met.ok && toPublicConfig(met.config).miroEnabled).toBe(true);
  });

  it('accepteert alleen een agendamap, zonder iCal-links', () => {
    const r = validateConfig({ agendaFolder: '~/Jaarplanning', miroBoardUrl: MIRO });
    if (!r.ok) throw new Error('verwacht geldige config');
    expect(r.config.icalUrls).toEqual([]);
    expect(toPublicConfig(r.config).calendarCount).toBe(1);
  });

  it('telt de Excel-map mee als extra agenda', () => {
    const r = validateConfig({ ...minimal, agendaFolder: 'planning' });
    if (!r.ok) throw new Error('verwacht geldige config');
    expect(toPublicConfig(r.config).calendarCount).toBe(2);
  });
});

describe('resolveFolder', () => {
  it('maakt een relatief pad relatief aan de map van config.json', () => {
    expect(resolveFolder('planning', '/etc/pi')).toBe('/etc/pi/planning');
    expect(resolveFolder('/srv/planning', '/etc/pi')).toBe('/srv/planning');
  });

  it('vervangt ~ door de thuismap', () => {
    expect(resolveFolder('~/Jaarplanning', '/x')).toMatch(/\/Jaarplanning$/);
    expect(resolveFolder('~/Jaarplanning', '/x').startsWith('~')).toBe(false);
  });
});

describe('loadConfigFile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-planner-test-'));

  it('meldt een ontbrekend bestand', () => {
    const r = loadConfigFile(join(dir, 'bestaat-niet.json'));
    expect(!r.ok && r.errors[0]?.message).toBe('Het bestand bestaat niet.');
  });

  it('meldt kapotte JSON met regel en kolom', () => {
    const path = join(dir, 'kapot.json');
    writeFileSync(path, '{\n  "icalUrls": ["a"],\n  "theme": "dark",\n}\n');
    const r = loadConfigFile(path);
    expect(!r.ok && r.errors[0]?.message).toMatch(/^Geen geldige JSON \(regel 4, kolom 1\)/);
  });

  it('leest een bestand met BOM (bijv. opgeslagen in Kladblok)', () => {
    const path = join(dir, 'bom.json');
    writeFileSync(path, '\uFEFF' + JSON.stringify(minimal));
    expect(loadConfigFile(path).ok).toBe(true);
  });

  it('maakt config.json aan uit het voorbeeld en overschrijft niets', () => {
    const path = join(dir, 'sub', 'config.json');
    const example = resolve(__dirname, '../config.example.json');
    ensureConfigFile(path, example);
    expect(existsSync(path)).toBe(true);
    writeFileSync(path, '{"eigen": true}');
    ensureConfigFile(path, example);
    expect(readFileSync(path, 'utf8')).toBe('{"eigen": true}');
  });
});
