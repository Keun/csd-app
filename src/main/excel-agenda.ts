import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { CalendarEvent, SyncStatus } from '../shared/types';
import type { AgendaSource } from './agenda';
import { rangeForYear } from './ical';
import { parseJaarplanning } from './jaarplanning';
import { dateKeyStartUtc } from './timezone';
import { readXlsx } from './xlsx';

// Agenda uit een Excel-jaarplanning in een map (op de Pi een netwerkmap).
// Het nieuwste .xlsx-bestand in de map telt. Zodra er een bestand bijkomt of
// verandert, leest de app het opnieuw in; de vorige versie blijft zichtbaar
// tot de nieuwe goed gelezen is.

export interface FileInfo {
  name: string;
  mtimeMs: number;
  size: number;
}

export interface ExcelCache {
  version: 1;
  fileName: string;
  fileMtimeMs: number;
  events: CalendarEvent[];
}

export interface ExcelDeps {
  ensureFolder(folder: string): void;
  listFiles(folder: string): FileInfo[];
  readFile(path: string): Uint8Array;
  /** Bewaakt de map; geeft een functie die het bewaken stopt. */
  watch(folder: string, onChange: () => void): () => void;
  readCache(): ExcelCache | null;
  writeCache(cache: ExcelCache): void;
  now(): number;
  log(message: string): void;
}

export interface ExcelSettings {
  folder: string;
  timezone: string;
  calendarIndex: number;
  /** Controle-interval naast het bewaken (vangt gemiste meldingen op). */
  pollMs?: number;
  /** Zo lang moet een bestand onveranderd zijn voor het gelezen wordt. */
  settleMs?: number;
}

const DEFAULT_POLL_MS = 60_000;
const DEFAULT_SETTLE_MS = 2_000;

/** Kandidaat: .xlsx, geen Office-slotbestand (~$…) en geen verborgen bestand. */
export function isPlanningFile(name: string): boolean {
  return /\.xlsx$/i.test(name) && !name.startsWith('~$') && !name.startsWith('.');
}

export class ExcelAgendaService implements AgendaSource {
  private readonly settings: Required<ExcelSettings>;
  private readonly deps: ExcelDeps;
  private events: CalendarEvent[] = [];
  /** Laatst goed ingelezen bestand. */
  private loaded: FileInfo | null = null;
  /** Laatst mislukt bestand (niet steeds opnieuw proberen). */
  private failed: FileInfo | null = null;
  private hash = '';
  private revision = 0;
  private status: SyncStatus = { state: 'syncing', lastSuccess: null };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopWatching: (() => void) | null = null;
  private stopped = true;
  private readonly memo = new Map<number, CalendarEvent[]>();
  private readonly eventListeners = new Set<(revision: number) => void>();
  private readonly statusListeners = new Set<(status: SyncStatus) => void>();

  constructor(settings: ExcelSettings, deps: ExcelDeps) {
    this.settings = {
      pollMs: DEFAULT_POLL_MS,
      settleMs: DEFAULT_SETTLE_MS,
      ...settings,
    };
    this.deps = deps;
  }

  start(): void {
    this.stopped = false;
    this.loadCache();
    try {
      this.deps.ensureFolder(this.settings.folder);
      this.stopWatching = this.deps.watch(this.settings.folder, () =>
        this.schedule(this.settings.settleMs),
      );
    } catch (e) {
      this.deps.log(`Agendamap bewaken lukt niet: ${(e as Error).message}`);
    }
    this.scan();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.stopWatching?.();
    this.stopWatching = null;
    this.eventListeners.clear();
    this.statusListeners.clear();
  }

  getEvents(year: number): CalendarEvent[] {
    const memo = this.memo.get(year);
    if (memo) return memo;
    const tz = this.settings.timezone;
    const range = rangeForYear(year, tz);
    const events = this.events.filter((e) => {
      const start = e.allDay ? dateKeyStartUtc(e.start, tz) : Date.parse(e.start);
      const end = e.allDay ? dateKeyStartUtc(e.end, tz) : Date.parse(e.end);
      return start < range.end && Math.max(end, start + 1) > range.start;
    });
    this.memo.set(year, events);
    return events;
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  syncNow(): Promise<void> {
    this.scan(true);
    return Promise.resolve();
  }

  handleResume(): void {
    if (!this.stopped) this.scan();
  }

  onEventsUpdated(listener: (revision: number) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onStatus(listener: (status: SyncStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.scan();
    }, delayMs);
  }

  private loadCache(): void {
    let cache: ExcelCache | null;
    try {
      cache = this.deps.readCache();
    } catch {
      cache = null;
    }
    if (cache?.version !== 1 || !Array.isArray(cache.events)) return;
    this.applyEvents(cache.events);
    this.setStatus({
      state: 'syncing',
      lastSuccess: new Date(cache.fileMtimeMs).toISOString(),
      detail: cache.fileName,
    });
  }

  /** Zoekt het nieuwste bestand en leest het in als het nieuw of gewijzigd is. */
  private scan(force = false): void {
    if (this.stopped) return;
    const lastSuccess = this.loaded
      ? new Date(this.loaded.mtimeMs).toISOString()
      : this.status.lastSuccess;

    let newest: FileInfo | undefined;
    try {
      newest = this.deps
        .listFiles(this.settings.folder)
        .filter((f) => isPlanningFile(f.name))
        .sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name))[0];
    } catch {
      newest = undefined;
    }

    if (!newest) {
      this.setStatus({
        state: 'error',
        lastSuccess,
        message: 'Geen Excel-bestand gevonden',
        detail: `Zet de jaarplanning (.xlsx) in de map ${this.settings.folder}`,
      });
      return this.schedule(this.settings.pollMs);
    }

    const same = (f: FileInfo | null) =>
      f !== null &&
      f.name === newest.name &&
      f.mtimeMs === newest.mtimeMs &&
      f.size === newest.size;
    if (!force && same(this.failed)) return this.schedule(this.settings.pollMs);
    if (!force && same(this.loaded)) {
      if (this.status.state !== 'ok') this.setOk();
      return this.schedule(this.settings.pollMs);
    }

    // Wordt het bestand nog geschreven (kopiëren via het netwerk)? Even wachten.
    const age = this.deps.now() - newest.mtimeMs;
    if (age < this.settings.settleMs) {
      return this.schedule(this.settings.settleMs - age + 100);
    }

    try {
      const sheets = readXlsx(this.deps.readFile(join(this.settings.folder, newest.name)));
      const result = parseJaarplanning(sheets, {
        timezone: this.settings.timezone,
        calendarIndex: this.settings.calendarIndex,
        fileName: newest.name,
      });
      for (const w of result.warnings) this.deps.log(`${newest.name}: ${w}`);
      this.loaded = newest;
      this.failed = null;
      this.applyEvents(result.events);
      this.setOk();
      this.deps.log(`Jaarplanning ingelezen: ${newest.name} (${result.events.length} afspraken)`);
      try {
        this.deps.writeCache({
          version: 1,
          fileName: newest.name,
          fileMtimeMs: newest.mtimeMs,
          events: result.events,
        });
      } catch (e) {
        this.deps.log(`Cache opslaan mislukt: ${(e as Error).message}`);
      }
    } catch (e) {
      const reason = (e as Error).message;
      // Net gewijzigd? Misschien nog niet helemaal gekopieerd: nog eens proberen.
      if (age < 15_000) return this.schedule(3_000);
      this.deps.log(`Jaarplanning lezen mislukt (${newest.name}): ${reason}`);
      this.setStatus({
        state: 'error',
        lastSuccess,
        message: 'Excel-bestand onleesbaar',
        detail: `${newest.name}: ${reason}`,
      });
      this.failed = newest;
    }
    this.schedule(this.settings.pollMs);
  }

  private setOk(): void {
    if (!this.loaded) return;
    this.setStatus({
      state: 'ok',
      lastSuccess: new Date(this.loaded.mtimeMs).toISOString(),
      detail: this.loaded.name,
    });
  }

  /** Alleen bij echt andere afspraken: nieuwe revisie en melding aan de UI. */
  private applyEvents(events: CalendarEvent[]): void {
    const hash = createHash('sha256').update(JSON.stringify(events)).digest('hex');
    if (hash === this.hash) return;
    this.hash = hash;
    this.events = events;
    this.revision++;
    this.memo.clear();
    for (const listener of this.eventListeners) listener(this.revision);
  }

  private setStatus(status: SyncStatus): void {
    const same = JSON.stringify(status) === JSON.stringify(this.status);
    this.status = status;
    if (!same) for (const listener of this.statusListeners) listener(status);
  }
}

/** Echte bestandssysteem-koppelingen voor ExcelAgendaService. */
export function nodeExcelDeps(cachePath: string, log: (message: string) => void): ExcelDeps {
  return {
    ensureFolder: (folder) => mkdirSync(folder, { recursive: true }),
    listFiles: (folder) =>
      readdirSync(folder, { withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => {
          const st = statSync(join(folder, d.name));
          return { name: d.name, mtimeMs: st.mtimeMs, size: st.size };
        }),
    readFile: (path) => readFileSync(path),
    watch: (folder, onChange) => {
      const watcher = watch(folder, { persistent: false }, () => onChange());
      watcher.on('error', (e) => log(`Map bewaken gestopt: ${e.message}`));
      return () => watcher.close();
    },
    readCache: () => {
      try {
        return JSON.parse(readFileSync(cachePath, 'utf8')) as ExcelCache;
      } catch {
        return null;
      }
    },
    writeCache: (cache) => {
      mkdirSync(dirname(cachePath), { recursive: true });
      const tmp = `${cachePath}.tmp`;
      writeFileSync(tmp, JSON.stringify(cache), { mode: 0o600 });
      renameSync(tmp, cachePath);
    },
    now: () => Date.now(),
    log,
  };
}
