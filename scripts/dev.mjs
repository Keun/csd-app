// Ontwikkelmodus: Vite-devserver voor de renderer, tsc --watch voor main en
// preload, en Electron in venstermodus (1920 × 1080) met DRY_RUN=1.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { resolve } from 'node:path';
import electronPath from 'electron';

const root = resolve(import.meta.dirname, '..');
const tsc = resolve(root, 'node_modules/.bin/tsc');

function buildMain() {
  return new Promise((ok, fail) => {
    const p = spawn(tsc, ['-p', 'tsconfig.main.json'], { cwd: root, stdio: 'inherit' });
    p.on('exit', (code) => (code === 0 ? ok() : fail(new Error('tsc faalde'))));
  });
}

await buildMain();
const server = await createServer({ configFile: resolve(root, 'vite.config.ts') });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5173/';

let electron = null;
let restarting = false;

function startElectron() {
  electron = spawn(electronPath, ['.', '--windowed', '--dev'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, VITE_DEV_SERVER_URL: url, DRY_RUN: '1' },
  });
  electron.on('exit', () => {
    if (restarting) return;
    void server.close();
    watcher.kill();
    process.exit(0);
  });
}

// Hoofdproces opnieuw starten als main/preload gewijzigd zijn.
const watcher = spawn(tsc, ['-p', 'tsconfig.main.json', '--watch', '--preserveWatchOutput'], {
  cwd: root,
  stdio: 'ignore',
});
let timer = null;
watch(resolve(root, 'dist'), { recursive: true }, (_event, file) => {
  if (!file || !file.endsWith('.js') || file.startsWith('renderer')) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!electron) return;
    restarting = true;
    electron.once('exit', () => {
      restarting = false;
      startElectron();
    });
    electron.kill();
  }, 300);
});

startElectron();
