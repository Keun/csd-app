import { beforeEach, describe, expect, it } from 'vitest';
import { isDryRun, powerOff, resetPowerState, type RunResult } from '../src/main/power';

function deps(results: RunResult[], dryRun = false) {
  const calls: string[] = [];
  const logs: string[] = [];
  return {
    calls,
    logs,
    deps: {
      dryRun,
      log: (m: string) => logs.push(m),
      run: (command: string, args: string[]) => {
        calls.push([command, ...args].join(' '));
        return Promise.resolve(results.shift() ?? { code: 1, stderr: 'geen' });
      },
    },
  };
}

beforeEach(() => resetPowerState());

describe('isDryRun', () => {
  it('zet nooit echt uit met DRY_RUN=1, in ontwikkelmodus of buiten Linux', () => {
    expect(isDryRun({ DRY_RUN: '1' }, false, 'linux')).toBe(true);
    expect(isDryRun({}, true, 'linux')).toBe(true);
    expect(isDryRun({}, false, 'darwin')).toBe(true);
    expect(isDryRun({}, false, 'linux')).toBe(false);
  });
});

describe('powerOff', () => {
  it('voert in proefmodus niets uit en logt alleen', async () => {
    const t = deps([], true);
    expect(await powerOff(t.deps)).toEqual({ ok: true, dryRun: true });
    expect(t.calls).toEqual([]);
    expect(t.logs[0]).toMatch(/DRY_RUN/);
  });

  it('gebruikt systemctl poweroff', async () => {
    const t = deps([{ code: 0, stderr: '' }]);
    expect(await powerOff(t.deps)).toEqual({ ok: true, dryRun: false });
    expect(t.calls).toEqual(['/usr/bin/systemctl poweroff']);
  });

  it('valt terug op sudo -n als polkit het niet toestaat', async () => {
    const t = deps([
      { code: 1, stderr: 'Access denied' },
      { code: 0, stderr: '' },
    ]);
    expect(await powerOff(t.deps)).toEqual({ ok: true, dryRun: false });
    expect(t.calls).toEqual([
      '/usr/bin/systemctl poweroff',
      '/usr/bin/sudo -n /usr/bin/systemctl poweroff',
    ]);
  });

  it('meldt het netjes als beide niet mogen, en mag daarna opnieuw', async () => {
    const t = deps([
      { code: 1, stderr: 'Access denied' },
      { code: 1, stderr: 'a password is required' },
    ]);
    const r = await powerOff(t.deps);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(/install\.sh/);
    const again = deps([{ code: 0, stderr: '' }]);
    expect(await powerOff(again.deps)).toEqual({ ok: true, dryRun: false });
  });
});
