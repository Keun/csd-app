import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  powerMonitor,
  powerSaveBlocker,
  session,
  type WebContents,
} from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { resolveTheme, WINDOW_BACKGROUND } from '../shared/theme';
import type { IpcEventChannel, IpcInvokeChannel } from '../shared/ipc';
import type { AppInfo, AppShortcut, Config, ConfigState } from '../shared/types';
import { combineSources, type AgendaSource } from './agenda';
import { CalendarService, fetchIcs, fileCache } from './calendar';
import { ExcelAgendaService, nodeExcelDeps } from './excel-agenda';
import { ensureConfigFile, loadConfigFile, toPublicConfig } from './config';
import { parseShortcut } from '../shared/shortcut';
import { matchShortcut } from './keys';
import {
  clearMarker,
  decideGpu,
  GPU_FAILURES_TO_REMEMBER,
  markerExists,
  relaxHelperSandbox,
  writeMarker,
} from './gpu';
import { createLogger, logDirectory } from './logger';
import { isDryRun, powerOff, runCommand } from './power';
import { watchRenderer } from './render-watch';
import { MiroPanel } from './miro';
import { runSmokeChecks } from './smoke';

const argv = process.argv;
const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const isDev = Boolean(devServerUrl) || argv.includes('--dev');
const windowed = argv.includes('--windowed') || isDev;

// Electron-vlaggen voor de Pi (SPEC: Raspberry Pi installatie).
app.commandLine.appendSwitch('disable-features', 'Translate');
app.commandLine.appendSwitch('no-default-browser-check');

// Aparte gebruikersmap voor tests (config/cache), zodat de echte niet geraakt wordt.
if (process.env.PI_PLANNER_USER_DATA) {
  app.setPath('userData', resolve(process.env.PI_PLANNER_USER_DATA));
}

/** Model van de Raspberry Pi (leeg op andere computers). */
function piModel(): string {
  try {
    return readFileSync('/proc/device-tree/model', 'utf8').replace(/\0/g, '').trim();
  } catch {
    return '';
  }
}

// Grafisch (zie gpu.ts). Op de Pi ANGLE op OpenGL ES; werkte de GPU eerder
// niet, dan meteen zonder hardwareversnelling (geen foutmeldingen bij elke start).
const model = piModel();
const gpu = decideGpu({
  env: process.env,
  argv,
  platform: process.platform,
  arch: process.arch,
  markerExists: markerExists(app.getPath('userData')),
  model,
});
// Pi 3: netwerkdienst in het hoofdproces en GPU-proces zonder sandbox (zie gpu.ts).
const helpersRelaxed = relaxHelperSandbox({
  env: process.env,
  platform: process.platform,
  arch: process.arch,
  model,
});
if (helpersRelaxed) {
  app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess2');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}
if (gpu.clearMarker) clearMarker(app.getPath('userData'));
if (gpu.off) {
  app.disableHardwareAcceleration();
  // Ook geen hardware-videodecodering proberen (vaInitialize-meldingen).
  app.commandLine.appendSwitch('disable-accelerated-video-decode');
  // Let op: niet 'disable-software-rasterizer' gebruiken; op de Pi 3 gaf dat
  // een wit scherm.
} else {
  app.commandLine.appendSwitch('enable-gpu-rasterization');
  if (gpu.angleGles) app.commandLine.appendSwitch('use-angle', 'gles');
}
/** Exit-code voor start.sh: "opnieuw starten zonder hardwareversnelling". */
const EXIT_GPU_FALLBACK = 75;
/** Na zoveel mislukte GPU-processen meteen opnieuw starten zonder GPU. */
const GPU_FAILURES_BEFORE_RESTART = 3;

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let config: Config | null = null;
let configState: ConfigState;
let calendar: AgendaSource | null = null;
let miro: MiroPanel | null = null;
/** Alleen via "Sluit app" of uitzetten mag het venster dicht (kioskmodus). */
let quitting = false;
const dryRun = isDryRun(process.env, isDev, process.platform);
const DEFAULT_SHUTDOWN = parseShortcut('Control+Alt+Q');

function handle(channel: IpcInvokeChannel, fn: (...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (_event, ...args: unknown[]) => fn(...args));
}

// Logboek (nooit links loggen). Bij tests in de testmap, in ontwikkelmodus
// alleen de console.
const log = createLogger({
  toFile: !isDev || Boolean(process.env.PI_PLANNER_LOG_DIR),
  toConsole: true,
  dir: process.env.PI_PLANNER_USER_DATA
    ? join(resolve(process.env.PI_PLANNER_USER_DATA), 'logs')
    : logDirectory(process.env),
});

process.on('uncaughtException', (e) => log(`Onverwachte fout: ${e.stack ?? e.message}`));
process.on('unhandledRejection', (e) => log(`Onverwerkte fout: ${String(e)}`));

/** (Her)start de kalendermotor met de huidige config. */
function startCalendar(): void {
  calendar?.stop();
  calendar = null;
  if (!config) return;
  const userData = app.getPath('userData');
  const sources: AgendaSource[] = [];
  if (config.icalUrls.length > 0) {
    sources.push(
      new CalendarService(config, {
        fetchText: fetchIcs,
        ...fileCache(join(userData, 'cache.json')),
        now: () => Date.now(),
        log,
      }),
    );
  }
  if (config.agendaFolder) {
    sources.push(
      new ExcelAgendaService(
        {
          folder: config.agendaFolder,
          timezone: config.timezone,
          calendarIndex: config.icalUrls.length,
        },
        nodeExcelDeps(join(userData, 'jaarplanning-cache.json'), log),
      ),
    );
  }
  calendar = combineSources(sources, config.timezone);
  calendar.onEventsUpdated((revision) => send('calendar:events-updated', revision));
  calendar.onStatus((status) => send('calendar:sync-status', status));
  calendar.start();
}

/** Miro-paneel aanmaken, bijwerken of weghalen volgens de huidige config. */
function syncMiro(): void {
  if (!mainWindow) return;
  const url = config?.miroBoardUrl ?? null;
  if (!url) {
    miro?.destroy();
    miro = null;
    return;
  }
  if (miro) {
    miro.setUrl(url);
    return;
  }
  miro = new MiroPanel(mainWindow, {
    url,
    backgroundColor: WINDOW_BACKGROUND[currentTheme()],
    onState: (state) => send('miro:state', state),
    onBeforeInput: onBeforeInput,
    log,
  });
  miro.start();
}

function runShortcut(shortcut: AppShortcut, source: WebContents): void {
  switch (shortcut) {
    case 'reload-miro':
      miro?.reload();
      return;
    case 'refresh-calendar':
      void calendar?.syncNow();
      return;
    case 'devtools':
      if (source.isDevToolsOpened()) source.closeDevTools();
      else source.openDevTools({ mode: 'detach' });
      return;
    case 'shutdown-dialog':
      // De dialoog staat in de kalender: focus daarheen (ook als Miro hem had).
      mainWindow?.webContents.focus();
      send('app:shortcut', shortcut);
      return;
    case 'toggle-miro':
      send('app:shortcut', shortcut); // de renderer regelt de lay-out
      return;
    case 'blocked':
      return;
  }
}

/** Sneltoetsen van de app, zowel in de kalender als in Miro. */
function onBeforeInput(event: Electron.Event, input: Electron.Input, source: WebContents): void {
  const fallback = DEFAULT_SHUTDOWN.ok ? DEFAULT_SHUTDOWN.shortcut : null;
  const shutdown = config?.shutdownShortcut ?? fallback;
  if (!shutdown) return;
  const shortcut = matchShortcut(input, { shutdown, isDev, kiosk: !windowed });
  if (!shortcut) return;
  event.preventDefault();
  runShortcut(shortcut, source);
}

function isYear(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1970 && v <= 2200;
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

/** " (abc1234)": de git-commit die install.sh heeft gebouwd, als bekend. */
function buildVersion(): string {
  try {
    const commit = readFileSync(join(__dirname, '..', 'versie.txt'), 'utf8').trim();
    return /^[0-9a-f]{4,40}$/.test(commit) ? ` (${commit})` : '';
  } catch {
    return '';
  }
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
  win.webContents.on('before-input-event', (event, input) =>
    onBeforeInput(event, input, win.webContents),
  );
  // Kioskmodus: Alt+F4 van de compositor e.d. sluiten het venster niet.
  win.on('close', (event) => {
    if (!windowed && !quitting) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Normaal tonen zodra de eerste tekening klaar is. Komt dat signaal niet
  // (bijv. als het GPU-proces steeds faalt), dan toch tonen na 8 s.
  const showFallback = setTimeout(() => {
    if (win.isDestroyed() || win.isVisible()) return;
    log('Venster getoond zonder ready-to-show (tekenen traag of GPU-problemen)');
    win.show();
  }, 8000);
  win.once('ready-to-show', () => {
    clearTimeout(showFallback);
    win.show();
  });

  // Kalender vastgelopen? Opnieuw laden in plaats van een leeg scherm.
  win.webContents.on('render-process-gone', (_e, details) => {
    log(`Kalenderweergave gestopt (${details.reason}); opnieuw laden`);
    if (details.reason !== 'clean-exit') setTimeout(() => win.webContents.reload(), 1000);
  });

  watchRenderer(win, log);
  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
  return win;
}

app.whenReady().then(() => {
  log(
    `Pi Planner ${app.getVersion()}${buildVersion()} gestart${dryRun ? ' (proefmodus: niet echt uitzetten)' : ''}`,
  );
  log(`Grafisch: ${gpu.reason}`);
  if (helpersRelaxed)
    log('Hulpprocessen: netwerkdienst in de app, GPU-proces zonder sandbox (Pi 3)');
  const mb = (bytes: number): number => Math.round(bytes / 1024 / 1024);
  log(`Geheugen: ${mb(freemem())} MB vrij van ${mb(totalmem())} MB`);
  // De kalender-UI heeft geen browserrechten nodig (camera, meldingen, ...).
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, callback) => callback(false));
  // Geen standaardmenu: dat bevat sneltoetsen als Ctrl+R (pagina herladen) en
  // DevTools. Alleen bewerken (knippen/plakken) en op macOS het app-menu.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      { role: 'editMenu' as const },
    ]),
  );

  configState = loadConfig();
  handle('app:get-info', (): AppInfo => ({ isDev, theme: currentTheme() }));
  handle('config:get', () => {
    log('Weergave gestart: instellingen opgevraagd');
    return configState;
  });
  handle('config:reload', () => {
    configState = loadConfig();
    startCalendar();
    syncMiro();
    send('config:changed', configState);
    return configState;
  });
  handle('calendar:get-events', (year) => {
    if (!isYear(year)) throw new Error('Ongeldig jaar');
    return calendar?.getEvents(year) ?? [];
  });
  handle('calendar:get-status', () => calendar?.getStatus() ?? null);
  handle('calendar:refresh', async () => {
    await calendar?.syncNow();
  });
  handle('miro:set-bounds', (bounds) => miro?.setBounds(bounds));
  handle('miro:reload', () => miro?.reload());
  handle('miro:get-state', () => miro?.getState() ?? null);
  handle('miro:snapshot', () => miro?.snapshot() ?? null);
  handle('power:shutdown', () => powerOff({ run: runCommand, log, dryRun }));
  handle('app:quit', () => {
    log('"Sluit app" gekozen');
    quitting = true;
    calendar?.stop();
    app.exit(0);
  });

  startCalendar();
  // Na sluimerstand kunnen timers stil hebben gestaan.
  powerMonitor.on('resume', () => calendar?.handleResume());

  powerSaveBlocker.start('prevent-display-sleep');
  mainWindow = createWindow();
  syncMiro();

  if (process.env.PI_PLANNER_SMOKE) {
    void runSmokeChecks(mainWindow, process.env.PI_PLANNER_SMOKE, () => miro);
  }
});

// Faalt het GPU-proces (de grafische chip kan geen OpenGL ES 3.0, zoals op
// een Pi 3)? Na 2 keer onthouden: volgende starts meteen zonder GPU. Na 3 keer
// nu opnieuw starten zonder GPU: via start.sh met een eigen exit-code, anders
// door de app zelf.
let gpuFailures = 0;
app.on('child-process-gone', (_event, details) => {
  if (details.type !== 'GPU') {
    const name = details.name ?? details.serviceName ?? details.type;
    log(
      `Hulpproces ${name} gestopt (${details.reason}, code ${details.exitCode}); Chromium start het opnieuw`,
    );
    return;
  }
  log(`GPU-proces gestopt (${details.reason}, code ${details.exitCode})`);
  if (!gpu.rememberFailures || details.reason === 'clean-exit') return;
  gpuFailures++;
  if (gpuFailures === GPU_FAILURES_TO_REMEMBER) {
    const ok = writeMarker(app.getPath('userData'), `${details.reason}, code ${details.exitCode}`);
    if (ok) log('GPU werkt niet op deze Pi: voortaan meteen zonder hardwareversnelling');
  }
  if (gpuFailures < GPU_FAILURES_BEFORE_RESTART) return;
  log('GPU werkt niet: opnieuw starten zonder hardwareversnelling');
  quitting = true;
  if (process.env.PI_PLANNER_SUPERVISED === '1') {
    app.exit(EXIT_GPU_FALLBACK);
  } else {
    app.relaunch({ args: [...process.argv.slice(1), '--gpu-off'] });
    app.exit(0);
  }
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('window-all-closed', () => app.quit());
