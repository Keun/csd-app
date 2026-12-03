import { describe, expect, it } from 'vitest';
import { parseShortcut } from '../src/shared/shortcut';

describe('parseShortcut', () => {
  it('normaliseert de standaardcombinatie', () => {
    const r = parseShortcut('Control+Alt+Q');
    expect(r).toEqual({
      ok: true,
      shortcut: {
        control: true,
        alt: true,
        shift: false,
        meta: false,
        key: 'Q',
        accelerator: 'Control+Alt+Q',
      },
    });
  });

  it('accepteert schrijfvarianten', () => {
    const r = parseShortcut(' alt + ctrl + q ');
    expect(r.ok && r.shortcut.accelerator).toBe('Control+Alt+Q');
    expect(parseShortcut('Control+Alt+end').ok).toBe(true);
  });

  it.each([
    ['Q', /Ctrl of Alt/],
    ['Shift+Super+Q', /Ctrl of Alt/],
    ['Control+Alt', /mist een gewone toets/],
    ['Control+Q+W', /meer dan één/],
    ['Control+Alt+Foo', /kent de toets/],
    ['Control+Alt+Escape', /Esc/],
    ['Control+M', /al in gebruik/],
    ['Alt+F4', /al in gebruik/],
    ['', /leeg/],
  ])('weigert %s', (input, message) => {
    const r = parseShortcut(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(message);
  });
});
