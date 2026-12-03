import { app, BrowserWindow, powerSaveBlocker, session, ipcMain } from 'electron';
import { join } from 'node:path';
import { resolveTheme, WINDOW_BACKGROUND } from '../shared/theme';
import type { AppInfo, IpcChannel } from '../shared/ipc';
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

function handle(channel: IpcChannel, fn: () => unknown): void {
  ipcMain.handle(channel, fn);
}

function createWindow(): BrowserWindow {
  const theme = resolveTheme('auto');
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

  handle('app:get-info', (): AppInfo => ({ isDev, theme: resolveTheme('auto') }));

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
