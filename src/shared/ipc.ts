import type {
  AppInfo,
  AppShortcut,
  CalendarEvent,
  ConfigState,
  MiroBounds,
  MiroState,
  PowerResult,
  SyncStatus,
} from './types';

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
  | 'calendar:refresh'
  | 'miro:set-bounds'
  | 'miro:reload'
  | 'miro:get-state'
  | 'miro:snapshot'
  | 'power:shutdown'
  | 'app:quit';
export type IpcEventChannel =
  | 'config:changed'
  | 'calendar:events-updated'
  | 'calendar:sync-status'
  | 'miro:state'
  | 'app:shortcut';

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
  /** Plek van het Miro-kader in het venster; null verbergt het Miro-paneel. */
  setMiroBounds(bounds: MiroBounds | null): Promise<void>;
  /** Miro opnieuw laden (knop, Ctrl+Shift+R, "Opnieuw proberen"). */
  reloadMiro(): Promise<void>;
  getMiroState(): Promise<MiroState | null>;
  onMiroState(listener: (state: MiroState) => void): () => void;
  /** Momentopname van Miro (data-URL) voor achter het afsluitvenster, of null. */
  getMiroSnapshot(): Promise<string | null>;
  /** "Zet uit": het hoofdproces zet de Pi uit (in proefmodus alleen loggen). */
  requestShutdown(): Promise<PowerResult>;
  /** "Sluit app": app sluiten met exit-code 0 (naar het bureaublad). */
  quitApp(): Promise<void>;
  /** Sneltoetsen die het hoofdproces afvangt, ook als Miro de focus heeft. */
  onShortcut(listener: (shortcut: AppShortcut) => void): () => void;
}
