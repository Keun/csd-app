import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveTheme, WINDOW_BACKGROUND } from '../src/shared/theme';

describe('resolveTheme', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 3, h, m);

  it('is licht van 07:00 tot 19:00 en anders donker', () => {
    expect(resolveTheme('auto', at(6, 59))).toBe('dark');
    expect(resolveTheme('auto', at(7, 0))).toBe('light');
    expect(resolveTheme('auto', at(18, 59))).toBe('light');
    expect(resolveTheme('auto', at(19, 0))).toBe('dark');
  });

  it('respecteert een vast thema', () => {
    expect(resolveTheme('light', at(23))).toBe('light');
    expect(resolveTheme('dark', at(12))).toBe('dark');
  });
});

describe('vensterachtergrond', () => {
  it('komt overeen met --color-window-bg in tokens.css', () => {
    const css = readFileSync(resolve(__dirname, '../src/renderer/styles/tokens.css'), 'utf8');
    for (const theme of ['light', 'dark'] as const) {
      const block = css.split(`[data-theme='${theme}']`)[1] ?? '';
      const match = /--color-window-bg:\s*(#[0-9a-f]{6})/i.exec(block);
      expect(match?.[1]?.toLowerCase()).toBe(WINDOW_BACKGROUND[theme].toLowerCase());
    }
  });
});
