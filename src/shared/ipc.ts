/**
 * Namen van IPC-kanalen tussen hoofdproces en preload. De preload mag alleen
 * types importeren (een gesandboxte preload kan geen eigen modules laden),
 * dus kanalen zijn een type: elke string wordt door de compiler gecontroleerd.
 */
export type IpcChannel = 'app:get-info';

export interface AppInfo {
  isDev: boolean;
  theme: 'light' | 'dark';
}

/** De API die de preload als `window.piPlanner` aan de renderer geeft. */
export interface PiPlannerApi {
  getAppInfo(): Promise<AppInfo>;
}
