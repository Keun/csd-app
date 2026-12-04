export type ThemeSetting = 'auto' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

/** Licht van 07:00 tot 19:00, anders donker (SPEC: theme "auto"). */
export function resolveTheme(setting: ThemeSetting, now: Date = new Date()): Theme {
  if (setting !== 'auto') return setting;
  const hour = now.getHours();
  return hour >= 7 && hour < 19 ? 'light' : 'dark';
}

/**
 * Vensterachtergrond voor BrowserWindow.backgroundColor (voorkomt een witte
 * flits bij de start). Moet gelijk blijven aan --color-window-bg in
 * tokens.css; tests/theme.test.ts bewaakt dat.
 */
export const WINDOW_BACKGROUND: Record<Theme, string> = {
  light: '#E3E3E8',
  dark: '#1C1C1E',
};
