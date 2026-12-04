import type { CalendarEvent, SyncStatus } from '../shared/types';
import { mergeCalendars } from './ical';

/** Een bron van afspraken: de Excel-jaarplanning of een iCal-feed. */
export interface AgendaSource {
  start(): void;
  stop(): void;
  getEvents(year: number): CalendarEvent[];
  getStatus(): SyncStatus;
  /** Nu bijwerken (Ctrl+R). */
  syncNow(): Promise<void>;
  /** Na sluimerstand. */
  handleResume(): void;
  onEventsUpdated(listener: (revision: number) => void): () => void;
  onStatus(listener: (status: SyncStatus) => void): () => void;
}

const SEVERITY: Record<SyncStatus['state'], number> = { ok: 0, syncing: 1, offline: 2, error: 3 };

/** Combineert de status van meerdere bronnen: de ernstigste telt. */
export function combineStatus(statuses: SyncStatus[]): SyncStatus {
  const [first, ...rest] = statuses;
  if (!first) return { state: 'ok', lastSuccess: null };
  if (rest.length === 0) return first;
  let worst = first;
  for (const s of rest) if (SEVERITY[s.state] > SEVERITY[worst.state]) worst = s;
  // Laatste geslaagde update = de oudste van alle bronnen.
  const times = statuses.map((s) => s.lastSuccess).filter((t): t is string => t !== null);
  const lastSuccess = times.length === statuses.length ? ([...times].sort()[0] ?? null) : null;
  return { ...worst, lastSuccess: worst.state === 'ok' ? lastSuccess : worst.lastSuccess };
}

/** Voegt bronnen samen tot één bron. */
export function combineSources(sources: AgendaSource[], timezone: string): AgendaSource {
  if (sources.length === 1 && sources[0]) return sources[0];
  let revision = 0;
  const eventListeners = new Set<(revision: number) => void>();
  const statusListeners = new Set<(status: SyncStatus) => void>();
  const unsubscribe: (() => void)[] = [];
  const status = () => combineStatus(sources.map((s) => s.getStatus()));

  return {
    start() {
      for (const source of sources) {
        unsubscribe.push(
          source.onEventsUpdated(() => {
            revision++;
            for (const l of eventListeners) l(revision);
          }),
          source.onStatus(() => {
            const s = status();
            for (const l of statusListeners) l(s);
          }),
        );
        source.start();
      }
    },
    stop() {
      for (const fn of unsubscribe) fn();
      for (const source of sources) source.stop();
      eventListeners.clear();
      statusListeners.clear();
    },
    getEvents: (year) =>
      mergeCalendars(
        sources.map((s) => s.getEvents(year)),
        timezone,
      ),
    getStatus: status,
    syncNow: async () => {
      await Promise.all(sources.map((s) => s.syncNow()));
    },
    handleResume: () => {
      for (const s of sources) s.handleResume();
    },
    onEventsUpdated(listener) {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    },
    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
  };
}
