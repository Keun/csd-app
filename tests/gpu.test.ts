import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clearMarker,
  decideGpu,
  isGles2OnlyPi,
  markerExists,
  markerPath,
  relaxHelperSandbox,
  writeMarker,
} from '../src/main/gpu';

const pi = { platform: 'linux', arch: 'arm64', argv: [] as string[] };

describe('decideGpu', () => {
  it('gebruikt op de Pi ANGLE op OpenGL ES en onthoudt mislukkingen', () => {
    const d = decideGpu({ ...pi, env: {}, markerExists: false });
    expect(d).toMatchObject({ off: false, angleGles: true, rememberFailures: true });
  });

  it('start meteen zonder GPU als die eerder niet werkte (geen foutmeldingen)', () => {
    const d = decideGpu({ ...pi, env: {}, markerExists: true });
    expect(d).toMatchObject({ off: true, angleGles: false, rememberFailures: false });
    expect(d.reason).toMatch(/PI_PLANNER_GPU=on/);
  });

  it('PI_PLANNER_GPU=on probeert de GPU opnieuw en wist de markering', () => {
    const d = decideGpu({ ...pi, env: { PI_PLANNER_GPU: 'on' }, markerExists: true });
    expect(d).toMatchObject({ off: false, angleGles: true, clearMarker: true });
  });

  it('PI_PLANNER_GPU=off en --gpu-off zetten de GPU uit', () => {
    expect(decideGpu({ ...pi, env: { PI_PLANNER_GPU: 'off' }, markerExists: false }).off).toBe(
      true,
    );
    expect(decideGpu({ ...pi, argv: ['--gpu-off'], env: {}, markerExists: false }).off).toBe(true);
  });

  it('verandert niets op andere computers (bijv. de Mac)', () => {
    const d = decideGpu({
      platform: 'darwin',
      arch: 'arm64',
      argv: [],
      env: {},
      markerExists: true,
    });
    expect(d).toMatchObject({ off: false, angleGles: false, rememberFailures: false });
  });
});

describe('Pi-model', () => {
  it("herkent Pi's met alleen OpenGL ES 2.0", () => {
    for (const model of [
      'Raspberry Pi 3 Model B Plus Rev 1.3',
      'Raspberry Pi 3 Model B Rev 1.2',
      'Raspberry Pi 2 Model B Rev 1.1',
      'Raspberry Pi Model B Rev 2',
      'Raspberry Pi Zero 2 W Rev 1.0',
      'Raspberry Pi Compute Module 3 Plus Rev 1.0',
    ]) {
      expect(isGles2OnlyPi(model), model).toBe(true);
    }
    for (const model of [
      'Raspberry Pi 4 Model B Rev 1.4',
      'Raspberry Pi 5 Model B Rev 1.0',
      'Raspberry Pi 400 Rev 1.0',
      'Raspberry Pi Compute Module 4 Rev 1.0',
      '',
    ]) {
      expect(isGles2OnlyPi(model), model).toBe(false);
    }
  });

  it('start op een Pi 3 meteen zonder GPU, ook zonder markering', () => {
    const d = decideGpu({
      ...pi,
      env: {},
      markerExists: false,
      model: 'Raspberry Pi 3 Model B Plus Rev 1.3',
    });
    expect(d).toMatchObject({ off: true, rememberFailures: false });
    expect(d.reason).toMatch(/Raspberry Pi 3 Model B Plus.*OpenGL ES 3\.0/);
    const pi5 = decideGpu({
      ...pi,
      env: {},
      markerExists: false,
      model: 'Raspberry Pi 5 Model B Rev 1.0',
    });
    expect(pi5.off).toBe(false);
  });
});

describe('markering', () => {
  it('schrijft, herkent en wist het bestand', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'pi-planner-gpu-')), 'sub');
    expect(markerExists(dir)).toBe(false);
    expect(writeMarker(dir, 'abnormal-exit, code 5')).toBe(true);
    expect(markerExists(dir)).toBe(true);
    expect(readFileSync(markerPath(dir), 'utf8')).toMatch(/PI_PLANNER_GPU=on/);
    clearMarker(dir);
    expect(existsSync(markerPath(dir))).toBe(false);
  });
});

describe('relaxHelperSandbox', () => {
  const pi3 = {
    env: {},
    platform: 'linux',
    arch: 'arm64',
    model: 'Raspberry Pi 3 Model B Plus Rev 1.3',
  };

  it('alleen op een Pi 3 (en ouder)', () => {
    expect(relaxHelperSandbox(pi3)).toBe(true);
    expect(relaxHelperSandbox({ ...pi3, model: 'Raspberry Pi 5 Model B Rev 1.0' })).toBe(false);
    expect(relaxHelperSandbox({ ...pi3, platform: 'darwin' })).toBe(false);
  });

  it('PI_PLANNER_HELPER_SANDBOX=on houdt de sandbox aan', () => {
    expect(relaxHelperSandbox({ ...pi3, env: { PI_PLANNER_HELPER_SANDBOX: 'on' } })).toBe(false);
  });
});
