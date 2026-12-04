import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ExcelAgendaService,
  isPlanningFile,
  type ExcelCache,
  type ExcelDeps,
} from '../src/main/excel-agenda';
import type { SyncStatus } from '../src/shared/types';
import { makeXlsx, type TestSheet } from './helpers/make-xlsx';

const HEADER = {
  A: 'Week',
  B: 'Datum',
  D: 'Maandag',
  E: 'Dinsdag',
  F: 'Woensdag',
  G: 'Donderdag',
  H: 'Vrijdag',
};

function planning(title: string): Uint8Array {
  const sheet: TestSheet = {
    name: 'Jaarplanning_2627',
    rows: { 1: HEADER, 2: { A: '36', B: '31-08 t/m 06-09', D: title } },
  };
  return makeXlsx([sheet]);
}

interface FakeFile {
  data: Uint8Array;
  mtimeMs: number;
}

function fakeDeps() {
  const files = new Map<string, FakeFile>();
  let onChange: (() => void) | null = null;
  let cache: ExcelCache | null = null;
  const reads: string[] = [];
  const deps: ExcelDeps = {
    ensureFolder: () => undefined,
    listFiles: () =>
      [...files].map(([name, f]) => ({ name, mtimeMs: f.mtimeMs, size: f.data.byteLength })),
    readFile: (path) => {
      reads.push(path);
      const f = files.get(path.split('/').pop() ?? '');
      if (!f) throw new Error('bestaat niet');
      return f.data;
    },
    watch: (_folder, cb) => {
      onChange = cb;
      return () => (onChange = null);
    },
    readCache: () => cache,
    writeCache: (c) => (cache = c),
    now: () => Date.now(),
    log: () => undefined,
  };
  return {
    deps,
    reads,
    getCache: () => cache,
    setCache: (c: ExcelCache) => (cache = c),
    /** Zet een bestand in de map, gewijzigd `ageMs` geleden. */
    put(name: string, data: Uint8Array, ageMs = 60_000) {
      files.set(name, { data, mtimeMs: Date.now() - ageMs });
      onChange?.();
    },
    remove(name: string) {
      files.delete(name);
      onChange?.();
    },
  };
}

function service(deps: ExcelDeps) {
  const s = new ExcelAgendaService(
    {
      folder: '/map',
      timezone: 'Europe/Amsterdam',
      calendarIndex: 0,
      pollMs: 60_000,
      settleMs: 2_000,
    },
    deps,
  );
  const statuses: SyncStatus[] = [];
  const revisions: number[] = [];
  s.onStatus((st) => statuses.push(st));
  s.onEventsUpdated((r) => revisions.push(r));
  const titles = () => s.getEvents(2026).map((e) => e.title);
  return { s, statuses, revisions, titles };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-04T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('isPlanningFile', () => {
  it('neemt alleen echte .xlsx-bestanden', () => {
    expect(isPlanningFile('Jaarplanning 26-27.xlsx')).toBe(true);
    expect(isPlanningFile('PLANNING.XLSX')).toBe(true);
    expect(isPlanningFile('~$Jaarplanning.xlsx')).toBe(false);
    expect(isPlanningFile('._Jaarplanning.xlsx')).toBe(false);
    expect(isPlanningFile('planning.xls')).toBe(false);
    expect(isPlanningFile('planning.csv')).toBe(false);
  });
});

describe('ExcelAgendaService', () => {
  it('leest het nieuwste bestand en negeert Office-slotbestanden', () => {
    const fs = fakeDeps();
    fs.put('oud.xlsx', planning('Oud'), 120_000);
    fs.put('nieuw.xlsx', planning('Nieuw'), 60_000);
    fs.put('~$nieuw.xlsx', new Uint8Array(10), 1_000_000);
    const { s, titles } = service(fs.deps);
    s.start();
    expect(titles()).toEqual(['Nieuw']);
    expect(s.getStatus()).toMatchObject({ state: 'ok', detail: 'nieuw.xlsx' });
    expect(fs.getCache()?.fileName).toBe('nieuw.xlsx');
    s.stop();
  });

  it('past alles automatisch aan als er een nieuwe versie in de map komt', () => {
    const fs = fakeDeps();
    fs.put('planning.xlsx', planning('Versie 1'));
    const { s, titles, revisions } = service(fs.deps);
    s.start();
    expect(titles()).toEqual(['Versie 1']);

    fs.put('planning v2.xlsx', planning('Versie 2'), 0);
    expect(titles()).toEqual(['Versie 1']); // nog aan het kopiëren: even wachten
    vi.advanceTimersByTime(2_500);
    expect(titles()).toEqual(['Versie 2']);
    expect(revisions).toEqual([1, 2]);
    s.stop();
  });

  it('ziet een overschreven bestand ook zonder melding (controle elke minuut)', () => {
    const fs = fakeDeps();
    fs.put('planning.xlsx', planning('Versie 1'));
    const { s, titles } = service(fs.deps);
    s.start();
    fs.deps.watch = () => () => undefined;
    // Bestand stil vervangen (geen watch-melding): de periodieke controle vindt het.
    const before = fs.reads.length;
    fs.put('planning.xlsx', planning('Versie 2'), 30_000);
    vi.advanceTimersByTime(2_500); // watch-melding uit put() → al opgepakt
    vi.advanceTimersByTime(60_000);
    expect(titles()).toEqual(['Versie 2']);
    expect(fs.reads.length).toBeGreaterThan(before);
    s.stop();
  });

  it('leest een ongewijzigd bestand niet opnieuw en meldt geen nieuwe revisie', () => {
    const fs = fakeDeps();
    fs.put('planning.xlsx', planning('Versie 1'));
    const { s, revisions } = service(fs.deps);
    s.start();
    vi.advanceTimersByTime(5 * 60_000);
    expect(fs.reads).toHaveLength(1);
    expect(revisions).toEqual([1]);
    s.stop();
  });

  it('houdt bij een kapot bestand de vorige afspraken en meldt de fout', () => {
    const fs = fakeDeps();
    fs.put('planning.xlsx', planning('Goed'));
    const { s, titles } = service(fs.deps);
    s.start();
    fs.put('kapot.xlsx', new TextEncoder().encode('geen excel'), 20_000);
    vi.advanceTimersByTime(2_500);
    expect(titles()).toEqual(['Goed']);
    expect(s.getStatus()).toMatchObject({
      state: 'error',
      message: 'Excel-bestand onleesbaar',
      detail: expect.stringContaining('kapot.xlsx'),
    });
    const reads = fs.reads.length;
    vi.advanceTimersByTime(3 * 60_000);
    expect(fs.reads.length).toBe(reads); // niet blijven proberen

    fs.remove('kapot.xlsx');
    vi.advanceTimersByTime(2_500);
    expect(s.getStatus()).toMatchObject({ state: 'ok', detail: 'planning.xlsx' });
    s.stop();
  });

  it('probeert een net gekopieerd, nog onleesbaar bestand opnieuw', () => {
    const fs = fakeDeps();
    const { s, titles } = service(fs.deps);
    s.start();
    fs.put('planning.xlsx', planning('Volledig').slice(0, 50), 3_000);
    vi.advanceTimersByTime(100);
    expect(s.getStatus().state).not.toBe('ok');
    fs.put('planning.xlsx', planning('Volledig'), 3_000);
    vi.advanceTimersByTime(3_000);
    expect(titles()).toEqual(['Volledig']);
    s.stop();
  });

  it('meldt een lege map', () => {
    const fs = fakeDeps();
    const { s } = service(fs.deps);
    s.start();
    expect(s.getStatus()).toMatchObject({ state: 'error', message: 'Geen Excel-bestand gevonden' });
    s.stop();
  });

  it('toont bij het opstarten meteen de bewaarde afspraken', () => {
    const fs = fakeDeps();
    fs.setCache({
      version: 1,
      fileName: 'planning.xlsx',
      fileMtimeMs: Date.parse('2026-11-01T08:00:00Z'),
      events: [
        {
          id: 'x',
          title: 'Uit cache',
          start: '2026-09-01',
          end: '2026-09-02',
          allDay: true,
          calendarIndex: 0,
          color: '#007AFF',
        },
      ],
    });
    fs.deps.listFiles = () => {
      throw new Error('netwerkmap weg');
    };
    const { s, titles } = service(fs.deps);
    s.start();
    expect(titles()).toEqual(['Uit cache']);
    expect(s.getStatus()).toMatchObject({
      state: 'error',
      lastSuccess: '2026-11-01T08:00:00.000Z',
    });
    s.stop();
  });
});
