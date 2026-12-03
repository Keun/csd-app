import { app, BrowserWindow, powerSaveBlocker, session, ipcMain } from 'electron';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { resolveTheme, WINDOW_BACKGROUND } from '../shared/theme';
import type { IpcEventChannel, IpcInvokeChannel } from '../shared/ipc';
import type { AppInfo, Config, ConfigState } from '../shared/types';
import { ensureConfigFile, loadConfigFile, toPublicConfig } from './config';
import { runSmokeChecks } from './smoke';

const argv = process.argv;
const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const isDev = Boolean(devServerUrl) || argv.includes('--dev');
const windowed = argv.includes('--windowed') || isDev;

// Electron-vlaggen voor de Pi (SPEC: Raspberry Pi installatie).
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('disable-features', 'Translate');
app.commandLine.appendSwitch('no-default-browser-check');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let config: Config | null = null;
let configState: ConfigState;

function handle(channel: IpcInvokeChannel, fn: () => unknown): void {
  ipcMain.handle(channel, fn);
}

function send(channel: IpcEventChannel, value: unknown): void {
  mainWindow?.webContents.send(channel, value);
}

/**
 * Waar config.json staat: --config=<pad> of PI_PLANNER_CONFIG; in
 * ontwikkelmodus ./config.json als die bestaat; anders de gebruikersmap van de
 * app (~/.config/pi-planner op de Pi), aangemaakt uit config.example.json.
 */
function resolveConfigPath(): string {
  const fromArg = argv.find((a) => a.startsWith('--config='))?.slice('--config='.length);
  const explicit = fromArg ?? process.env.PI_PLANNER_CONFIG;
  if (explicit) return resolve(explicit);
  const projectConfig = join(app.getAppPath(), 'config.json');
  if (isDev && existsSync(projectConfig)) return projectConfig;
  const path = join(app.getPath('userData'), 'config.json');
  ensureConfigFile(path, join(app.getAppPath(), 'config.example.json'));
  return path;
}

function loadConfig(): ConfigState {
  let path = '';
  try {
    path = resolveConfigPath();
  } catch (e) {
    config = null;
    const message = `De instellingen konden niet worden aangemaakt (${(e as Error).message}).`;
    return { ok: false, path, errors: [{ field: null, message }] };
  }
  const result = loadConfigFile(path);
  if (result.ok) {
    config = result.config;
    return { ok: true, path, config: toPublicConfig(result.config) };
  }
  config = null;
  return { ok: false, path, errors: result.errors };
}

function currentTheme() {
  return resolveTheme(config?.theme ?? 'auto');
}

function createWindow(): BrowserWindow {
  const theme = currentTheme();
  const win = new BrowserWindow({
    width: 1920,
    height: 1080,
    show: false,
    backgroundColor: WINDOW_BACKGROUND[theme],
    kiosk: !windowed,
    fullscreen: !windowed,
    frame: windowed,
    autoHideMenuBar: true,
    title: 'Pi Planner',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  // De kalender-UI navigeert nooit weg en opent geen eigen vensters.
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.once('ready-to-show', () => win.show());

  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
  return win;
}

app.whenReady().then(() => {
  // De kalender-UI heeft geen browserrechten nodig (camera, meldingen, ...).
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, callback) => callback(false));

  configState = loadConfig();
  handle('app:get-info', (): AppInfo => ({ isDev, theme: currentTheme() }));
  handle('config:get', () => configState);
  handle('config:reload', () => {
    configState = loadConfig();
    send('config:changed', configState);
    return configState;
  });

  powerSaveBlocker.start('prevent-display-sleep');
  mainWindow = createWindow();

  if (process.env.PI_PLANNER_SMOKE) {
    void runSmokeChecks(mainWindow, process.env.PI_PLANNER_SMOKE);
  }
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('window-all-closed', () => app.quit());
