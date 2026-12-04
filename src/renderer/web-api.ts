import type { IpcEventChannel, PiPlannerApi } from '../shared/ipc';
import { parseShortcut } from '../shared/shortcut';
import type { AppShortcut, ConfigState, Shortcut } from '../shared/types';
import { matchShortcut } from '../main/keys';

// Browsermodus: dezelfde API als de Electron-preload, maar via de lokale
// server (fetch voor acties, Server-Sent Events voor meldingen). Sneltoetsen
// vangt de pagina zelf af.

const API_HEADER = 'X-Pi-Planner';

async function call<T>(method: 'GET' | 'POST', path: string): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: method === 'POST' ? { [API_HEADER]: '1' } : {},
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Server antwoordt ${response.status} op ${path}`);
  return (await response.json()) as T;
}

type Listener = (value: never) => void;

export function createWebApi(): PiPlannerApi {
  const listeners = new Map<IpcEventChannel, Set<Listener>>();
  const shortcutListeners = new Set<(shortcut: AppShortcut) => void>();
  const initial = parseShortcut('Control+Alt+Q');
  let shutdown: Shortcut | null = initial.ok ? initial.shortcut : null;
  // Eén stream voor alle meldingen; EventSource verbindt vanzelf opnieuw.
  const stream = new EventSource('/api/stream');

  function subscribe<T>(channel: IpcEventChannel, listener: (value: T) => void): () => void {
    let set = listeners.get(channel);
    if (!set) {
      set = new Set();
      listeners.set(channel, set);
      stream.addEventListener(channel, (event) => {
        const value: unknown = JSON.parse((event as MessageEvent<string>).data);
        for (const fn of listeners.get(channel) ?? []) (fn as (v: unknown) => void)(value);
      });
    }
    set.add(listener as Listener);
    return () => set.delete(listener as Listener);
  }

  function useConfig(state: ConfigState): ConfigState {
    if (state.ok) {
      const parsed = parseShortcut(state.config.shutdownShortcut);
      if (parsed.ok) shutdown = parsed.shortcut;
    }
    return state;
  }
  subscribe<ConfigState>('config:changed', useConfig);

  const api: PiPlannerApi = {
    getAppInfo: () => call('GET', '/api/info'),
    getConfig: () => call<ConfigState>('GET', '/api/config').then(useConfig),
    reloadConfig: () => call<ConfigState>('POST', '/api/config/reload').then(useConfig),
    onConfigChanged: (listener) => subscribe('config:changed', listener),
    getEvents: (year) => call('GET', `/api/events?year=${encodeURIComponent(year)}`),
    onEventsUpdated: (listener) => subscribe('calendar:events-updated', listener),
    getSyncStatus: () => call('GET', '/api/status'),
    onSyncStatus: (listener) => subscribe('calendar:sync-status', listener),
    refreshCalendar: () => call('POST', '/api/refresh'),
    // Geen Miro in de browsermodus.
    setMiroBounds: () => Promise.resolve(),
    reloadMiro: () => Promise.resolve(),
    getMiroState: () => Promise.resolve(null),
    onMiroState: () => () => undefined,
    getMiroSnapshot: () => Promise.resolve(null),
    requestShutdown: () => call('POST', '/api/shutdown'),
    quitApp: () => call('POST', '/api/quit'),
    onShortcut: (listener) => {
      shortcutListeners.add(listener);
      return () => shortcutListeners.delete(listener);
    },
  };

  // Sneltoetsen (in Electron doet het hoofdproces dit).
  window.addEventListener(
    'keydown',
    (event) => {
      if (!shutdown) return;
      const shortcut = matchShortcut(
        {
          type: 'keyDown',
          key: event.key,
          code: event.code,
          control: event.ctrlKey,
          alt: event.altKey,
          shift: event.shiftKey,
          meta: event.metaKey,
          isAutoRepeat: event.repeat,
        },
        { shutdown, isDev: false, kiosk: true },
      );
      if (!shortcut) return;
      event.preventDefault();
      event.stopPropagation();
      if (shortcut === 'refresh-calendar') void api.refreshCalendar();
      if (shortcut === 'shutdown-dialog' || shortcut === 'toggle-miro') {
        for (const fn of shortcutListeners) fn(shortcut);
      }
    },
    { capture: true },
  );

  return api;
}
