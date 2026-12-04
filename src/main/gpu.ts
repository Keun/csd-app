import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Hardwareversnelling (GPU) op de Raspberry Pi.
//
// Electron eist OpenGL ES 3.0. Niet elke Pi kan dat (een Pi 3 bijvoorbeeld
// alleen ES 2.0); dan faalt het GPU-proces bij elke start ("eglCreateContext
// ES 3.0 failed") en tekent Chromium daarna alsnog zonder GPU. Om dat niet
// bij elke start opnieuw te proberen, onthoudt de app het in een
// markeringsbestand en start hij voortaan meteen zonder GPU.
// Opnieuw proberen: start één keer met PI_PLANNER_GPU=on (of verwijder het bestand).

export const GPU_MARKER_FILE = 'gpu-uit';
/** Zoveel mislukte GPU-processen in één run: de GPU werkt niet op deze Pi. */
export const GPU_FAILURES_TO_REMEMBER = 2;

export interface GpuInput {
  env: NodeJS.ProcessEnv;
  argv: string[];
  platform: string;
  arch: string;
  markerExists: boolean;
  /** Inhoud van /proc/device-tree/model, bijv. "Raspberry Pi 3 Model B Plus Rev 1.3". */
  model?: string;
}

/**
 * Pi's met de VideoCore IV-chip (Pi 1, 2, 3, Zero, Compute Module 1–3): alleen
 * OpenGL ES 2.0, dus nooit hardwareversnelling in Electron.
 */
export function isGles2OnlyPi(model: string | undefined): boolean {
  return /^Raspberry Pi (Zero|[123]\b|Model |Compute Module [123]\b)/.test(model?.trim() ?? '');
}

/**
 * Hulpprocessen van Chromium (netwerkdienst, GPU-proces) zonder eigen sandbox
 * draaien? Op een Pi 3 (Trixie) stoppen die direct na de start (code 5: de
 * sandbox blokkeert een systeemaanroep), waardoor de kalender nooit laadt.
 * De kalenderweergave zelf blijft altijd in de sandbox.
 * Uitzetten om te testen: PI_PLANNER_HELPER_SANDBOX=on.
 */
export function relaxHelperSandbox(
  input: Pick<GpuInput, 'env' | 'platform' | 'arch' | 'model'>,
): boolean {
  if (input.env.PI_PLANNER_HELPER_SANDBOX === 'on') return false;
  return input.platform === 'linux' && input.arch === 'arm64' && isGles2OnlyPi(input.model);
}

export interface GpuDecision {
  /** Zonder hardwareversnelling tekenen. */
  off: boolean;
  /** Waarom (voor het logboek). */
  reason: string;
  /** ANGLE op OpenGL ES (Pi: geen desktop-OpenGL ≥ 3). */
  angleGles: boolean;
  /** Markering weghalen (PI_PLANNER_GPU=on: opnieuw proberen). */
  clearMarker: boolean;
  /** Mislukte GPU-processen onthouden (alleen waar het zin heeft). */
  rememberFailures: boolean;
}

export function decideGpu(input: GpuInput): GpuDecision {
  const pi = input.platform === 'linux' && input.arch === 'arm64';
  const setting = input.env.PI_PLANNER_GPU;
  if (setting === 'off' || input.argv.includes('--gpu-off')) {
    return {
      off: true,
      reason: 'zonder hardwareversnelling (PI_PLANNER_GPU=off)',
      angleGles: false,
      clearMarker: false,
      rememberFailures: false,
    };
  }
  if (setting !== 'on' && pi && isGles2OnlyPi(input.model)) {
    return {
      off: true,
      reason: `zonder hardwareversnelling (${input.model?.trim()}: de grafische chip kan geen OpenGL ES 3.0)`,
      angleGles: false,
      clearMarker: false,
      rememberFailures: false,
    };
  }
  if (setting !== 'on' && pi && input.markerExists) {
    return {
      off: true,
      reason:
        'zonder hardwareversnelling (de GPU werkte eerder niet op deze Pi; ' +
        'opnieuw proberen: start met PI_PLANNER_GPU=on)',
      angleGles: false,
      clearMarker: false,
      rememberFailures: false,
    };
  }
  return {
    off: false,
    reason: pi ? 'ANGLE op OpenGL ES (Raspberry Pi)' : 'standaard',
    angleGles: pi,
    clearMarker: setting === 'on',
    rememberFailures: pi,
  };
}

export function markerPath(userData: string): string {
  return join(userData, GPU_MARKER_FILE);
}

export function markerExists(userData: string): boolean {
  return existsSync(markerPath(userData));
}

export function clearMarker(userData: string): void {
  rmSync(markerPath(userData), { force: true });
}

/** Onthoudt dat de GPU niet werkt; true als dat lukte. */
export function writeMarker(userData: string, detail: string, now = new Date()): boolean {
  try {
    const path = markerPath(userData);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      `De GPU werkte niet (${detail}) op ${now.toISOString()}.\n` +
        'Pi Planner start daarom zonder hardwareversnelling.\n' +
        'Opnieuw proberen: verwijder dit bestand of start met PI_PLANNER_GPU=on.\n',
    );
    return true;
  } catch {
    return false;
  }
}
