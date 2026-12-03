import type { AppInfo, ConfigState } from './types';

/**
 * Namen van IPC-kanalen tussen hoofdproces en preload. De preload mag alleen
 * types importeren (een gesandboxte preload kan geen eigen modules laden),
 * dus kanalen zijn een type: elke string wordt door de compiler gecontroleerd.
 */
export type IpcInvokeChannel = 'app:get-info' | 'config:get' | 'config:reload';
export type IpcEventChannel = 'config:changed';

/** De API die de preload als `window.piPlanner` aan de renderer geeft. */
export interface PiPlannerApi {
  getAppInfo(): Promise<AppInfo>;
  getConfig(): Promise<ConfigState>;
  /** Leest config.json opnieuw (knop "Opnieuw proberen" bij een fout). */
  reloadConfig(): Promise<ConfigState>;
  onConfigChanged(listener: (state: ConfigState) => void): () => void;
}
