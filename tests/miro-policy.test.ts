import { describe, expect, it } from 'vitest';
import { matchShortcut, type KeyInput } from '../src/main/keys';
import {
  chromeUserAgent,
  hostOf,
  isAllowedNavigation,
  loadErrorMessage,
  popupDecision,
  retryDelayMs,
  sanitizeBounds,
} from '../src/main/miro-policy';

describe('navigatie in het Miro-paneel', () => {
  it.each([
    'https://miro.com/app/board/uXjVabc=/',
    'https://miro.com/login/',
    'https://www.miro.com/',
    'https://accounts.google.com/o/oauth2/v2/auth?client_id=x',
    'https://accounts.youtube.com/accounts/SetSID',
    'https://login.microsoftonline.com/common/oauth2/authorize',
    'https://appleid.apple.com/auth/authorize',
    'about:blank',
  ])('staat %s toe', (url) => {
    expect(isAllowedNavigation(url)).toBe(true);
  });

  it.each([
    'https://example.org/',
    'https://youtube.com/watch?v=x',
    'https://miro.com.evil.example/',
    'https://evilmiro.com/',
    'http://miro.com/app/board/x/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'geen url',
  ])('blokkeert %s', (url) => {
    expect(isAllowedNavigation(url)).toBe(false);
  });
});

describe('pop-ups uit Miro', () => {
  it('opent inloggen in een klein venster', () => {
    expect(popupDecision('https://accounts.google.com/signin')).toBe('login-window');
    expect(popupDecision('https://miro.com/social/google/?x=1')).toBe('login-window');
    expect(popupDecision('https://miro.com/sso/login/')).toBe('login-window');
  });

  it('opent een ander Miro-bord in het paneel zelf', () => {
    expect(popupDecision('https://miro.com/app/board/uXjVother=/')).toBe('open-in-panel');
  });

  it('blokkeert externe links', () => {
    expect(popupDecision('https://www.youtube.com/watch?v=x')).toBe('deny');
    expect(popupDecision('https://example.org/')).toBe('deny');
    expect(popupDecision('mailto:iemand@example.org')).toBe('deny');
  });

  it('logt alleen de host', () => {
    expect(hostOf('https://example.org/geheim?token=abc')).toBe('example.org');
    expect(hostOf('onzin')).toBe('onbekend');
  });
});

describe('user-agent', () => {
  it('haalt Electron en de app-naam weg', () => {
    const ua =
      'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) pi-planner/0.1.0 Chrome/140.0.7339.41 Electron/45.0.0 Safari/537.36';
    expect(chromeUserAgent(ua)).toBe(
      'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.7339.41 Safari/537.36',
    );
  });
});

describe('plek van het paneel', () => {
  it('rondt af en houdt de rechthoek binnen het venster', () => {
    expect(sanitizeBounds({ x: 972.4, y: 44.6, width: 936, height: 1024 }, 1920, 1080)).toEqual({
      x: 972,
      y: 45,
      width: 936,
      height: 1024,
    });
    expect(sanitizeBounds({ x: 1000, y: 40, width: 2000, height: 2000 }, 1920, 1080)).toEqual({
      x: 1000,
      y: 40,
      width: 920,
      height: 1040,
    });
  });

  it('weigert onzin en lege rechthoeken', () => {
    expect(sanitizeBounds(null, 1920, 1080)).toBeNull();
    expect(sanitizeBounds({ x: 0, y: 0, width: Number.NaN, height: 10 }, 1920, 1080)).toBeNull();
    expect(sanitizeBounds({ x: '0', y: 0, width: 10, height: 10 }, 1920, 1080)).toBeNull();
    expect(sanitizeBounds({ x: 1900, y: 0, width: 0, height: 10 }, 1920, 1080)).toBeNull();
    expect(sanitizeBounds({ x: 3000, y: 0, width: 100, height: 10 }, 1920, 1080)).toBeNull();
  });
});

describe('laadfouten', () => {
  it('geeft een Nederlandse uitleg', () => {
    expect(loadErrorMessage(-106)).toBe('Geen internetverbinding.');
    expect(loadErrorMessage(-130)).toBe('Geen verbinding met Miro. Controleer het netwerk.');
    expect(loadErrorMessage(-202)).toMatch(/certificaat/);
    expect(loadErrorMessage(-999)).toBe('Laden mislukt (foutcode -999).');
  });

  it('probeert het steeds minder vaak opnieuw, maximaal elke minuut', () => {
    expect([1, 2, 3, 4, 10].map(retryDelayMs)).toEqual([15_000, 30_000, 60_000, 60_000, 60_000]);
  });
});

describe('sneltoetsen', () => {
  const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
    type: 'keyDown',
    key: k,
    control: true,
    alt: false,
    shift: false,
    meta: false,
    ...mods,
  });

  it('herkent Ctrl+M, Ctrl+R en Ctrl+Shift+R', () => {
    expect(matchShortcut(key('m'))).toBe('toggle-miro');
    expect(matchShortcut(key('M'))).toBe('toggle-miro');
    expect(matchShortcut(key('r'))).toBe('refresh-calendar');
    expect(matchShortcut(key('R', { shift: true }))).toBe('reload-miro');
  });

  it('laat andere toetsen aan Miro (ook Esc en gewone letters)', () => {
    expect(matchShortcut(key('Escape', { control: false }))).toBeNull();
    expect(matchShortcut(key('m', { control: false }))).toBeNull();
    expect(matchShortcut(key('m', { alt: true }))).toBeNull();
    expect(matchShortcut(key('c'))).toBeNull();
    expect(matchShortcut(key('m', { type: 'keyUp' }))).toBeNull();
    expect(matchShortcut(key('m', { isAutoRepeat: true }))).toBeNull();
  });
});
