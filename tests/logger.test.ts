import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createLogger, formatLine, logDirectory } from '../src/main/logger';

describe('logDirectory', () => {
  it('gebruikt ~/.local/state/pi-planner, of XDG_STATE_HOME / PI_PLANNER_LOG_DIR', () => {
    expect(logDirectory({}, '/home/pi')).toBe('/home/pi/.local/state/pi-planner');
    expect(logDirectory({ XDG_STATE_HOME: '/x/state' }, '/home/pi')).toBe('/x/state/pi-planner');
    expect(logDirectory({ PI_PLANNER_LOG_DIR: '/tmp/logs' }, '/home/pi')).toBe('/tmp/logs');
  });
});

describe('createLogger', () => {
  it('schrijft één regel per melding met tijdstempel', () => {
    expect(formatLine('a\nb', new Date('2026-12-04T10:00:00Z'))).toBe(
      '2026-12-04T10:00:00.000Z a ⏎ b\n',
    );
  });

  it('roteert bij de maximale grootte naar app.log.1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pi-planner-log-'));
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const log = createLogger({ toFile: true, toConsole: false, dir, maxBytes: 200 });
    for (let i = 0; i < 10; i++) log(`melding ${i} ${'x'.repeat(30)}`);
    write.mockRestore();
    const file = join(dir, 'app.log');
    expect(log.file).toBe(file);
    expect(existsSync(`${file}.1`)).toBe(true);
    expect(statSync(file).size).toBeLessThanOrEqual(200);
    expect(readFileSync(file, 'utf8')).toContain('melding 9');
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('logt alleen naar de console als er geen bestand is', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const log = createLogger({ toFile: false, toConsole: false, dir: '/nergens' });
    log('hallo');
    expect(log.file).toBeNull();
    expect(String(write.mock.calls[0]?.[0])).toMatch(/\[pi-planner\] .* hallo/);
    write.mockRestore();
  });
});
