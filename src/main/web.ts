import { existsSync, readFileSync } from 'node:fs';
import { freemem, homedir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { resolveTheme } from '../shared/theme';
import type { Config, ConfigState } from '../shared/types';
import type { AgendaSource } from './agenda';
import { createAgenda } from './agenda-setup';
import { ensureConfigFile, loadConfigFile, toPublicConfig } from './config';
import { createLogger, logDirectory } from './logger';
import { isDryRun, powerOff, runCommand } from './power';
import { createWebServer } from './web-server';

// Browsermodus: zelfde kalender als de Electron-app, maar getoond in een
// gewone browser (Firefox in kioskmodus) via http://localhost:<poort>.
// Start: node dist/main/web.js  (op de Pi via deploy/start-web.sh).

const argv = process.argv;
const isDev = argv.includes('--dev');
const appDir = resolve(__dirname, '..', '..');
const port = Number(process.env.PI_PLANNER_PORT ?? 8765);

/** Map voor config en caches; dezelfde als de Electron-app gebruikt. */
function dataDirectory(): string {
  if (process.env.PI_PLANNER_USER_DATA) return resolve(process.env.PI_PLANNER_USER_DATA);
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'pi-planner');
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'pi-planner');
}

const dataDir = dataDirectory();
const dryRun = isDryRun(process.env, isDev, process.platform);
const log = createLogger({
  toFile: !isDev || Boolean(process.env.PI_PLANNER_LOG_DIR),
  toConsole: true,
  dir: logDirectory(process.env),
});

process.on('uncaughtException', (e) => log(`Onverwachte fout: ${e.stack ?? e.message}`));
process.on('unhandledRejection', (e) => log(`Onverwerkte fout: ${String(e)}`));

let config: Config | null = null;
let configState: ConfigState;
let calendar: AgendaSource | null = null;

/** --config=<pad> of PI_PLANNER_CONFIG; bij --dev ./config.json; anders de datamap. */
function resolveConfigPath(): string {
  const fromArg = argv.find((a) => a.startsWith('--config='))?.slice('--config='.length);
  const explicit = fromArg ?? process.env.PI_PLANNER_CONFIG;
  if (explicit) return resolve(explicit);
  const projectConfig = join(appDir, 'config.json');
  if (isDev && existsSync(projectConfig)) return projectConfig;
  const path = join(dataDir, 'config.json');
  ensureConfigFile(path, join(appDir, 'config.example.json'));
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
    // Geen Miro in de browsermodus (dat kan alleen in de Electron-app).
    return { ok: true, path, config: { ...toPublicConfig(result.config), miroEnabled: false } };
  }
  config = null;
  return { ok: false, path, errors: result.errors };
}

function buildVersion(): string {
  try {
    const commit = readFileSync(join(__dirname, '..', 'versie.txt'), 'utf8').trim();
    return /^[0-9a-f]{4,40}$/.test(commit) ? ` (${commit})` : '';
  } catch {
    return '';
  }
}

const web = createWebServer({
  staticDir: join(appDir, 'dist', 'renderer'),
  log,
  handlers: {
    appInfo: () => ({ isDev, theme: resolveTheme(config?.theme ?? 'auto') }),
    getConfig: () => configState,
    reloadConfig: () => {
      configState = loadConfig();
      startCalendar();
      web.broadcast('config:changed', configState);
      return configState;
    },
    getEvents: (year) => calendar?.getEvents(year) ?? [],
    getStatus: () => calendar?.getStatus() ?? null,
    refresh: async () => {
      await calendar?.syncNow();
    },
    shutdown: () => powerOff({ run: runCommand, log, dryRun }),
    quit: () => {
      log('"Sluit app" gekozen');
      stop(0);
    },
  },
});

function startCalendar(): void {
  calendar?.stop();
  calendar = null;
  if (!config) return;
  calendar = createAgenda(config, dataDir, log);
  calendar.onEventsUpdated((revision) => web.broadcast('calendar:events-updated', revision));
  calendar.onStatus((status) => web.broadcast('calendar:sync-status', status));
  calendar.start();
}

function stop(code: number): void {
  calendar?.stop();
  web.close();
  process.exit(code);
}

process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));

const app = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')) as { version: string };
log(
  `Pi Planner ${app.version}${buildVersion()} gestart (browsermodus)${dryRun ? ' (proefmodus: niet echt uitzetten)' : ''}`,
);
const mb = (bytes: number): number => Math.round(bytes / 1024 / 1024);
log(`Geheugen: ${mb(freemem())} MB vrij van ${mb(totalmem())} MB`);

configState = loadConfig();
startCalendar();

web.server.on('error', (error: NodeJS.ErrnoException) => {
  log(
    error.code === 'EADDRINUSE'
      ? `Poort ${port} is al in gebruik (draait Pi Planner al?)`
      : `Server kon niet starten: ${error.message}`,
  );
  process.exit(1);
});
web.server.listen(port, '127.0.0.1', () => {
  log(`Browsermodus: open http://localhost:${port}`);
});
