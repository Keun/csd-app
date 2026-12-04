import type { Theme, ThemeSetting } from './theme';

/** Een sneltoets, genormaliseerd uit Electron-notatie (bijv. "Control+Alt+Q"). */
export interface Shortcut {
  control: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  /** Hoofdtoets in Electron-notatie: "Q", "F4", "End", "Delete", ... */
  key: string;
  /** Genormaliseerde notatie, bijv. "Control+Alt+Q". */
  accelerator: string;
}

/** Gevalideerde configuratie (alleen in het hoofdproces: bevat geheime links). */
export interface Config {
  /** Map met de Excel-jaarplanning (absoluut pad), of null. */
  agendaFolder: string | null;
  /** Altijd https:// (webcal:// is al omgezet). Mag leeg zijn. */
  icalUrls: string[];
  refreshMinutes: number;
  timezone: string;
  locale: string;
  /** Link naar het Miro-bord, of null = geen Miro-paneel. */
  miroBoardUrl: string | null;
  miroWidthPercent: number;
  miroVisibleOnStart: boolean;
  shutdownShortcut: Shortcut;
  theme: ThemeSetting;
  /** Eén kleur per agenda; minder kleuren dan links → kleuren worden herhaald. */
  calendarColors: string[];
  /** "auto": zet zichzelf aan als de framerate onder 30 fps zakt. */
  reduceEffects: 'auto' | boolean;
}

/**
 * Het deel van de configuratie dat de renderer mag zien: zonder iCal-links en
 * zonder Miro-URL (die laadt het hoofdproces zelf in de Miro-view).
 */
export interface PublicConfig {
  calendarCount: number;
  /** Map met de Excel-jaarplanning (geen geheim), of null. */
  agendaFolder: string | null;
  refreshMinutes: number;
  timezone: string;
  locale: string;
  /** Is er een Miro-bord ingesteld? Zo niet: planning over het hele scherm. */
  miroEnabled: boolean;
  miroWidthPercent: number;
  miroVisibleOnStart: boolean;
  shutdownShortcut: string;
  theme: ThemeSetting;
  calendarColors: string[];
  reduceEffects: 'auto' | boolean;
}

export interface ConfigError {
  /** Veldnaam zoals in config.json, bijv. "icalUrls[1]"; null = het hele bestand. */
  field: string | null;
  message: string;
}

export type ConfigState =
  | { ok: true; path: string; config: PublicConfig }
  | { ok: false; path: string; errors: ConfigError[] };

/**
 * Een afspraak, genormaliseerd voor de UI.
 * - allDay: start/end zijn datums "JJJJ-MM-DD"; end is exclusief (zoals DTEND).
 * - anders: start/end zijn ISO-tijdstippen (UTC); de UI rekent om naar de
 *   tijdzone uit de config.
 */
export interface CalendarEvent {
  id: string;
  calendarIndex: number;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
  color: string;
}

export interface SyncStatus {
  /** offline = netwerk (iCal); error = probleem met de bron (bijv. Excel-bestand). */
  state: 'syncing' | 'ok' | 'offline' | 'error';
  /** ISO-tijdstip van de laatste geslaagde synchronisatie (ook uit cache). */
  lastSuccess: string | null;
  /** Korte Nederlandse foutomschrijving (nooit een URL). */
  message?: string;
  /** Extra uitleg, bijv. de bestandsnaam van de jaarplanning. */
  detail?: string;
}

export interface AppInfo {
  isDev: boolean;
  theme: Theme;
}

/** Sneltoetsen die het hoofdproces afvangt (ook als Miro de focus heeft). */
export type AppShortcut =
  | 'toggle-miro'
  | 'reload-miro'
  | 'refresh-calendar'
  | 'shutdown-dialog'
  | 'devtools'
  /** Afgevangen en genegeerd (Alt+F4, Ctrl+W in kioskmodus; ingedrukt houden). */
  | 'blocked';

/** Uitkomst van "Zet uit". */
export type PowerResult = { ok: true; dryRun: boolean } | { ok: false; message: string };

/** Toestand van het Miro-paneel. */
export type MiroState =
  | { state: 'loading' }
  | { state: 'ready' }
  | { state: 'error'; message: string; retryInSeconds: number | null };

/** Plek van het Miro-paneel in het venster (CSS-pixels), of null = verbergen. */
export interface MiroBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
