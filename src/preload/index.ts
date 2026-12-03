import { contextBridge, ipcRenderer } from 'electron';
import type { AppInfo, IpcChannel, PiPlannerApi } from '../shared/ipc';

function invoke<T>(channel: IpcChannel): Promise<T> {
  return ipcRenderer.invoke(channel) as Promise<T>;
}

// Smalle, getypeerde brug. In latere fasen komen hier getEvents,
// onEventsUpdated, onSyncStatus, requestShutdown, quitApp en toggleMiro bij.
const api: PiPlannerApi = {
  getAppInfo: (): Promise<AppInfo> => invoke<AppInfo>('app:get-info'),
};

contextBridge.exposeInMainWorld('piPlanner', api);
