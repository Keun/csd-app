import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clearMarker, decideGpu, markerExists, markerPath, writeMarker } from '../src/main/gpu';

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
