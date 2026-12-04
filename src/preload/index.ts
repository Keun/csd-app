import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { IpcEventChannel, IpcInvokeChannel, PiPlannerApi } from '../shared/ipc';

function invoke<T>(channel: IpcInvokeChannel, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args) as Promise<T>;
}

function subscribe<T>(channel: IpcEventChannel, listener: (value: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

// Smalle, getypeerde brug. In fase 6 komen hier requestShutdown en quitApp bij.
const api: PiPlannerApi = {
  getAppInfo: () => invoke('app:get-info'),
  getConfig: () => invoke('config:get'),
  reloadConfig: () => invoke('config:reload'),
  onConfigChanged: (listener) => subscribe('config:changed', listener),
  getEvents: (year) => invoke('calendar:get-events', year),
  onEventsUpdated: (listener) => subscribe('calendar:events-updated', listener),
  getSyncStatus: () => invoke('calendar:get-status'),
  onSyncStatus: (listener) => subscribe('calendar:sync-status', listener),
  refreshCalendar: () => invoke('calendar:refresh'),
  setMiroBounds: (bounds) => invoke('miro:set-bounds', bounds),
  reloadMiro: () => invoke('miro:reload'),
  getMiroState: () => invoke('miro:get-state'),
  onMiroState: (listener) => subscribe('miro:state', listener),
  onShortcut: (listener) => subscribe('app:shortcut', listener),
};

contextBridge.exposeInMainWorld('piPlanner', api);
