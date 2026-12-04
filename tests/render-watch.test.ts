import { describe, expect, it } from 'vitest';
import { maskUrls } from '../src/main/render-watch';

describe('maskUrls', () => {
  it('vervangt links door <link>', () => {
    expect(maskUrls('fout bij webcal://p01-caldav.example.com/geheim?x=1 laden')).toBe(
      'fout bij <link> laden',
    );
    expect(maskUrls('"https://a.b/c" en file:///home/x/index.html')).toBe('"<link>" en <link>');
  });

  it('laat gewone tekst staan', () => {
    expect(maskUrls('TypeError: x is undefined')).toBe('TypeError: x is undefined');
  });
});
