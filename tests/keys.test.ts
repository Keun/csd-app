import { describe, expect, it } from 'vitest';
import { keyMatches, matchShortcut, type KeyInput, type KeyOptions } from '../src/main/keys';
import { parseShortcut } from '../src/shared/shortcut';
import type { Shortcut } from '../src/shared/types';

function shortcut(accelerator: string): Shortcut {
  const r = parseShortcut(accelerator);
  if (!r.ok) throw new Error(r.message);
  return r.shortcut;
}

const options: KeyOptions = { shutdown: shortcut('Control+Alt+Q'), isDev: false, kiosk: true };

const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  type: 'keyDown',
  key: k,
  control: false,
  alt: false,
  shift: false,
  meta: false,
  ...mods,
});
const ctrl = (k: string, mods: Partial<KeyInput> = {}) => key(k, { control: true, ...mods });

describe('afsluitvenster', () => {
  it('opent met Ctrl+Alt+Q, ook als Alt een ander teken geeft (fysieke toets)', () => {
    expect(matchShortcut(ctrl('q', { alt: true, code: 'KeyQ' }), options)).toBe('shutdown-dialog');
    expect(matchShortcut(ctrl('œ', { alt: true, code: 'KeyQ' }), options)).toBe('shutdown-dialog');
  });

  it('vereist precies de ingestelde modificatietoetsen', () => {
    expect(matchShortcut(ctrl('q', { code: 'KeyQ' }), options)).toBeNull();
    expect(matchShortcut(key('q', { alt: true, code: 'KeyQ' }), options)).toBeNull();
    expect(matchShortcut(ctrl('q', { alt: true, shift: true, code: 'KeyQ' }), options)).toBeNull();
  });

  it('opent niet nog eens als je de toets ingedrukt houdt', () => {
    expect(matchShortcut(ctrl('q', { alt: true, code: 'KeyQ', isAutoRepeat: true }), options)).toBe(
      'blocked',
    );
  });

  it('volgt een andere ingestelde sneltoets', () => {
    const o = { ...options, shutdown: shortcut('Control+Alt+End') };
    expect(matchShortcut(ctrl('End', { alt: true }), o)).toBe('shutdown-dialog');
    expect(matchShortcut(ctrl('q', { alt: true, code: 'KeyQ' }), o)).toBeNull();
    const shift = { ...options, shutdown: shortcut('Control+Shift+Q') };
    expect(matchShortcut(ctrl('Q', { shift: true, code: 'KeyQ' }), shift)).toBe('shutdown-dialog');
  });

  it('herkent benoemde toetsen', () => {
    expect(keyMatches('Space', key(' '))).toBe(true);
    expect(keyMatches('Up', key('ArrowUp'))).toBe(true);
    expect(keyMatches('F4', key('F4'))).toBe(true);
    expect(keyMatches('Delete', key('Delete'))).toBe(true);
    expect(keyMatches('7', key('&', { code: 'Digit7' }))).toBe(true);
  });
});

describe('overige sneltoetsen', () => {
  it('herkent Ctrl+M, Ctrl+R en Ctrl+Shift+R', () => {
    expect(matchShortcut(ctrl('m'), options)).toBe('toggle-miro');
    expect(matchShortcut(ctrl('M'), options)).toBe('toggle-miro');
    expect(matchShortcut(ctrl('r'), options)).toBe('refresh-calendar');
    expect(matchShortcut(ctrl('R', { shift: true }), options)).toBe('reload-miro');
  });

  it('F12 opent DevTools alleen in ontwikkelmodus', () => {
    expect(matchShortcut(key('F12'), options)).toBeNull();
    expect(matchShortcut(key('F12'), { ...options, isDev: true })).toBe('devtools');
  });

  it('schakelt Alt+F4 en Ctrl+W uit in kioskmodus', () => {
    expect(matchShortcut(key('F4', { alt: true }), options)).toBe('blocked');
    expect(matchShortcut(ctrl('w'), options)).toBe('blocked');
    expect(matchShortcut(ctrl('w'), { ...options, kiosk: false })).toBeNull();
  });

  it('laat Esc en gewone toetsen aan Miro', () => {
    expect(matchShortcut(key('Escape'), options)).toBeNull();
    expect(matchShortcut(key('m'), options)).toBeNull();
    expect(matchShortcut(ctrl('m', { alt: true }), options)).toBeNull();
    expect(matchShortcut(ctrl('c'), options)).toBeNull();
    expect(matchShortcut(ctrl('m', { type: 'keyUp' }), options)).toBeNull();
    expect(matchShortcut(ctrl('m', { isAutoRepeat: true }), options)).toBeNull();
  });
});
