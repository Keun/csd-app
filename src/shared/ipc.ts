import type { AppInfo, CalendarEvent, ConfigState, SyncStatus } from './types';

/**
 * Namen van IPC-kanalen tussen hoofdproces en preload. De preload mag alleen
 * types importeren (een gesandboxte preload kan geen eigen modules laden),
 * dus kanalen zijn een type: elke string wordt door de compiler gecontroleerd.
 */
export type IpcInvokeChannel =
  | 'app:get-info'
  | 'config:get'
  | 'config:reload'
  | 'calendar:get-events'
  | 'calendar:get-status'
  | 'calendar:refresh';
export type IpcEventChannel = 'config:changed' | 'calendar:events-updated' | 'calendar:sync-status';

/** De API die de preload als `window.piPlanner` aan de renderer geeft. */
export interface PiPlannerApi {
  getAppInfo(): Promise<AppInfo>;
  getConfig(): Promise<ConfigState>;
  /** Leest config.json opnieuw (knop "Opnieuw proberen" bij een fout). */
  reloadConfig(): Promise<ConfigState>;
  onConfigChanged(listener: (state: ConfigState) => void): () => void;
  /** Afspraken voor het getoonde jaar: 1 januari t/m 31 maart van het jaar erna. */
  getEvents(year: number): Promise<CalendarEvent[]>;
  /** Wordt aangeroepen als de inhoud echt veranderd is; haal dan opnieuw op. */
  onEventsUpdated(listener: (revision: number) => void): () => void;
  getSyncStatus(): Promise<SyncStatus | null>;
  onSyncStatus(listener: (status: SyncStatus) => void): () => void;
  /** Nu verversen (Ctrl+R). */
  refreshCalendar(): Promise<void>;
}
