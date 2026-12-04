import { execFile } from 'node:child_process';
import type { PowerResult } from '../shared/types';

// De Raspberry Pi netjes uitzetten. Alleen vanuit het hoofdproces, met een vast
// commando (geen shell, geen invoer uit de renderer). Eerst `systemctl poweroff`
// (mag via polkit voor de ingelogde gebruiker); lukt dat niet, dan via de
// sudoers-regel die install.sh aanmaakt.

export interface RunResult {
  code: number | null;
  stderr: string;
}

export interface PowerDeps {
  run(command: string, args: string[]): Promise<RunResult>;
  log(message: string): void;
  /** Proefmodus: niets uitvoeren, alleen loggen. */
  dryRun: boolean;
}

const SYSTEMCTL = '/usr/bin/systemctl';

/**
 * Proefmodus bij DRY_RUN=1, in ontwikkelmodus en buiten Linux: dan wordt er
 * nooit echt uitgezet (CLAUDE.md: geen echte shutdown tijdens ontwikkelen).
 */
export function isDryRun(env: NodeJS.ProcessEnv, isDev: boolean, platform: string): boolean {
  return env.DRY_RUN === '1' || isDev || platform !== 'linux';
}

let busy = false;

export async function powerOff(deps: PowerDeps): Promise<PowerResult> {
  if (deps.dryRun) {
    deps.log('DRY_RUN: "Zet uit" gekozen; de Pi wordt niet echt uitgezet (systemctl poweroff).');
    return { ok: true, dryRun: true };
  }
  if (busy) return { ok: true, dryRun: false };
  busy = true;
  try {
    deps.log('Uitzetten: systemctl poweroff');
    const direct = await deps.run(SYSTEMCTL, ['poweroff']);
    if (direct.code === 0) return { ok: true, dryRun: false };
    deps.log(`systemctl poweroff mislukt (${direct.code}): ${direct.stderr.trim()}; via sudo`);

    const viaSudo = await deps.run('/usr/bin/sudo', ['-n', SYSTEMCTL, 'poweroff']);
    if (viaSudo.code === 0) return { ok: true, dryRun: false };
    deps.log(`sudo systemctl poweroff mislukt (${viaSudo.code}): ${viaSudo.stderr.trim()}`);
    busy = false;
    return {
      ok: false,
      message:
        'Geen toestemming om de Raspberry Pi uit te zetten. Draai deploy/install.sh opnieuw.',
    };
  } catch (e) {
    busy = false;
    deps.log(`Uitzetten mislukt: ${(e as Error).message}`);
    return { ok: false, message: 'Uitzetten is niet gelukt.' };
  }
}

/** Voor tests: de "bezig"-vlag terugzetten. */
export function resetPowerState(): void {
  busy = false;
}

/** Echt commando uitvoeren (zonder shell), met time-out. */
export function runCommand(command: string, args: string[]): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 15_000 }, (error, _stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolve({ code, stderr: String(stderr || error?.message || '') });
    });
  });
}
