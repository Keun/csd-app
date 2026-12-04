// Start de gebouwde app, laat src/main/smoke.ts controles uitvoeren in de
// echte renderer en print het resultaat.
// Gebruik: npm run smoke [-- --config=pad/naar/config.json]
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import electronPath from 'electron';

const root = resolve(import.meta.dirname, '..');
const shot = process.env.SMOKE_SCREENSHOT ?? resolve(tmpdir(), 'pi-planner-smoke.png');

const configArg = process.argv.find((a) => a.startsWith('--config='));

const child = spawn(electronPath, ['.', '--windowed', ...(configArg ? [configArg] : [])], {
  cwd: root,
  env: { ...process.env, PI_PLANNER_SMOKE: shot, DRY_RUN: '1' },
});

let out = '';
child.stdout.on('data', (d) => (out += d));
child.stderr.on('data', (d) => process.stderr.write(d));
const timeout = setTimeout(() => child.kill(), 90_000);

child.on('exit', () => {
  clearTimeout(timeout);
  const line = out.split('\n').find((l) => l.startsWith('SMOKE_RESULT '));
  if (!line) {
    console.error('Geen rookproefresultaat ontvangen.');
    process.exit(1);
  }
  const r = JSON.parse(line.slice('SMOKE_RESULT '.length));
  console.log(JSON.stringify(r, null, 2));
  console.log(`Schermafdruk: ${shot}`);
  const ok =
    r.typeofRequire === 'undefined' &&
    r.typeofProcess === 'undefined' &&
    r.typeofModule === 'undefined' &&
    r.typeofBuffer === 'undefined' &&
    Array.isArray(r.preloadApi) &&
    typeof r.csp === 'string' &&
    r.evalBlocked === true;
  console.log(ok ? 'ROOKPROEF GESLAAGD' : 'ROOKPROEF MISLUKT');
  process.exit(ok ? 0 : 1);
});
