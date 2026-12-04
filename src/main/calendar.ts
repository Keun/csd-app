import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CalendarEvent, Config, SyncStatus } from '../shared/types';
import type { AgendaSource } from './agenda';
import { mergeCalendars, parseCalendar, rangeForYear } from './ical';

// Kalendermotor: ophalen (alleen hier, in het hoofdproces), cachen, timer en
// sync-status. Geheime links worden nooit gelogd of in de cache opgeslagen;
// de cache bewaart alleen een hash van de link.

export const FETCH_TIMEOUT_MS = 20_000;
/** Na een fout: 3 nieuwe pogingen met oplopende wachttijd, dan het normale ritme. */
export const RETRY_DELAYS_MS = [30_000, 60_000, 120_000];

export type CalendarSettings = Pick<
  Config,
  'icalUrls' | 'refreshMinutes' | 'timezone' | 'calendarColors'
>;

export interface CacheFile {
  version: 1;
  lastSuccess: string | null;
  calendars: { key: string; ics: string }[];
}

export interface CalendarDeps {
  fetchText(url: string): Promise<string>;
  readCache(): CacheFile | null;
  writeCache(cache: CacheFile): void;
  now(): number;
  log(message: string): void;
}

function urlKey(url: string): string {
  return createHash('sha256').update(url).digest('hex').slice(0, 16);
}

/**
 * Inhoudshash om te zien of er echt iets veranderd is. DTSTAMP verandert bij
 * Google bij elke download, dus die regels tellen niet mee.
 */
export function contentHash(icsTexts: (string | null)[]): string {
  const hash = createHash('sha256');
  for (const text of icsTexts) {
    hash.update(text === null ? '\u0000' : text.replace(/^DTSTAMP[:;].*$/gm, ''));
    hash.update('\u0001');
  }
  return hash.digest('hex');
}

function describeError(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return 'geen antwoord binnen 20 s';
    if (/^HTTP \d+/.test(e.message)) return e.message;
    if (e.message === 'GEEN_ICAL') return 'antwoord is geen iCal-agenda';
  }
  return 'geen verbinding';
}

export class CalendarService implements AgendaSource {
  private readonly settings: CalendarSettings;
  private readonly deps: CalendarDeps;
  private readonly keys: string[];
  /** Laatste goede inhoud per agenda (null = nog nooit opgehaald). */
  private ics: (string | null)[];
  private hash = '';
  private revision = 0;
  private status: SyncStatus = { state: 'syncing', lastSuccess: null };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextSyncAt: number | null = null;
  private retryIndex = 0;
  private inFlight: Promise<void> | null = null;
  private stopped = false;
  private readonly eventsMemo = new Map<number, CalendarEvent[]>();
  private readonly eventListeners = new Set<(revision: number) => void>();
  private readonly statusListeners = new Set<(status: SyncStatus) => void>();

  constructor(settings: CalendarSettings, deps: CalendarDeps) {
    this.settings = settings;
    this.deps = deps;
    this.keys = settings.icalUrls.map(urlKey);
    this.ics = settings.icalUrls.map(() => null);
  }

  get intervalMs(): number {
    return this.settings.refreshMinutes * 60_000;
  }

  /** Eerst de cache tonen, daarna direct verversen. */
  start(): void {
    this.stopped = false;
    this.loadCache();
    void this.syncNow();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimer();
    this.eventListeners.clear();
    this.statusListeners.clear();
  }

  onEventsUpdated(listener: (revision: number) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onStatus(listener: (status: SyncStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  getRevision(): number {
    return this.revision;
  }

  /** Tijdstip (ms) van de volgende geplande synchronisatie, voor tests/diagnose. */
  getNextSyncAt(): number | null {
    return this.nextSyncAt;
  }

  /** Afspraken voor het getoonde jaar (1 jan t/m 31 maart erna), uit het geheugen. */
  getEvents(year: number): CalendarEvent[] {
    const memo = this.eventsMemo.get(year);
    if (memo) return memo;
    const range = rangeForYear(year, this.settings.timezone);
    const lists = this.ics.map((text, i) => {
      if (text === null) return [];
      try {
        return parseCalendar(text, {
          calendarIndex: i,
          color: this.colorFor(i),
          timezone: this.settings.timezone,
          range,
        });
      } catch (e) {
        this.deps.log(`Agenda ${i + 1}: kan niet gelezen worden (${(e as Error).message})`);
        return [];
      }
    });
    const events = mergeCalendars(lists, this.settings.timezone);
    this.eventsMemo.set(year, events);
    return events;
  }

  /**
   * Haalt alle agenda's op. Loopt er al een synchronisatie, dan wacht deze
   * aanroep daarop: nooit twee tegelijk, nooit een dubbele timer.
   */
  syncNow(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    this.clearTimer();
    this.inFlight = this.runSync().finally(() => {
      this.inFlight = null;
      if (!this.stopped) this.scheduleNext();
    });
    return this.inFlight;
  }

  /**
   * Na sluimerstand: timers kunnen stil hebben gestaan. Is de volgende sync al
   * verstreken, dan nu synchroniseren; anders de resterende tijd opnieuw plannen.
   */
  handleResume(): void {
    if (this.stopped || this.inFlight) return;
    const due = this.nextSyncAt ?? 0;
    if (this.deps.now() >= due) {
      void this.syncNow();
    } else {
      this.schedule(due - this.deps.now());
    }
  }

  private colorFor(index: number): string {
    const colors = this.settings.calendarColors;
    return colors[index % colors.length] ?? '#0A84FF';
  }

  private loadCache(): void {
    let cache: CacheFile | null = null;
    try {
      cache = this.deps.readCache();
    } catch {
      cache = null;
    }
    if (cache?.version === 1) {
      this.ics = this.keys.map((key) => cache.calendars.find((c) => c.key === key)?.ics ?? null);
      if (this.ics.some((t) => t !== null)) {
        this.applyContent();
        this.setStatus({ state: 'syncing', lastSuccess: cache.lastSuccess });
        return;
      }
    }
    this.setStatus({ state: 'syncing', lastSuccess: null });
  }

  private async runSync(): Promise<void> {
    this.setStatus({ state: 'syncing', lastSuccess: this.status.lastSuccess });
    const results = await Promise.allSettled(
      this.settings.icalUrls.map((url) => this.deps.fetchText(url)),
    );

    const problems: string[] = [];
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        this.ics[i] = r.value;
      } else {
        const why = describeError(r.reason);
        problems.push(this.settings.icalUrls.length > 1 ? `agenda ${i + 1}: ${why}` : why);
      }
    });

    this.applyContent();

    if (problems.length === 0) {
      this.retryIndex = 0;
      const lastSuccess = new Date(this.deps.now()).toISOString();
      this.setStatus({ state: 'ok', lastSuccess });
      this.saveCache(lastSuccess);
    } else {
      this.deps.log(`Synchronisatie mislukt: ${problems.join('; ')}`);
      // Gedeeltelijk gelukt? Die agenda's wel bewaren, met het oude tijdstip.
      if (problems.length < results.length) this.saveCache(this.status.lastSuccess);
      this.setStatus({
        state: 'offline',
        lastSuccess: this.status.lastSuccess,
        message: problems.join('; '),
      });
    }
  }

  /** Alleen bij echt gewijzigde inhoud: nieuwe revisie en melding aan de UI. */
  private applyContent(): void {
    const hash = contentHash(this.ics);
    if (hash === this.hash) return;
    this.hash = hash;
    this.revision++;
    this.eventsMemo.clear();
    for (const listener of this.eventListeners) listener(this.revision);
  }

  private saveCache(lastSuccess: string | null): void {
    const calendars = this.ics.flatMap((ics, i) =>
      ics === null ? [] : [{ key: this.keys[i] ?? '', ics }],
    );
    try {
      this.deps.writeCache({ version: 1, lastSuccess, calendars });
    } catch (e) {
      this.deps.log(`Cache opslaan mislukt: ${(e as Error).message}`);
    }
  }

  private scheduleNext(): void {
    if (this.status.state === 'ok') {
      this.schedule(this.intervalMs);
      return;
    }
    const retry = RETRY_DELAYS_MS[this.retryIndex];
    if (retry !== undefined) {
      this.retryIndex++;
      this.schedule(retry);
    } else {
      this.retryIndex = 0;
      this.schedule(this.intervalMs);
    }
  }

  private schedule(delayMs: number): void {
    this.clearTimer();
    this.nextSyncAt = this.deps.now() + delayMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.syncNow();
    }, delayMs);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private setStatus(status: SyncStatus): void {
    this.status = status;
    for (const listener of this.statusListeners) listener(status);
  }
}

/** Ophalen met timeout; controleert dat het antwoord een iCal-agenda is. */
export async function fetchIcs(url: string): Promise<string> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { Accept: 'text/calendar, */*;q=0.5', 'User-Agent': 'PiPlanner/0.1' },
    redirect: 'follow',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('GEEN_ICAL');
  return text;
}

/** Cache in een JSON-bestand; atomisch schrijven zodat een stroomstoring niets sloopt. */
export function fileCache(path: string): Pick<CalendarDeps, 'readCache' | 'writeCache'> {
  return {
    readCache() {
      try {
        return JSON.parse(readFileSync(path, 'utf8')) as CacheFile;
      } catch {
        return null;
      }
    },
    writeCache(cache) {
      mkdirSync(dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      // Alleen leesbaar voor de eigenaar: bevat agendagegevens.
      writeFileSync(tmp, JSON.stringify(cache), { mode: 0o600 });
      renameSync(tmp, path);
    },
  };
}
