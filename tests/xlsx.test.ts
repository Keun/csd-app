import { describe, expect, it } from 'vitest';
import { applyTint, cellRef, readXlsx } from '../src/main/xlsx';
import { parseXml } from '../src/main/xml';
import { makeXlsx } from './helpers/make-xlsx';

describe('parseXml', () => {
  it('leest elementen, attributen, entiteiten en namespaces', () => {
    const root = parseXml(
      '<?xml version="1.0"?><!-- x --><a:root xmlns:a="u" b="1 &amp; 2"><a:t>x &lt; y &#233;</a:t><e/><![CDATA[<raw>]]></a:root>',
    );
    expect(root.name).toBe('root');
    expect(root.attrs.b).toBe('1 & 2');
    expect(root.children.map((c) => c.name)).toEqual(['t', 'e']);
    expect(root.children[0]?.text).toBe('x < y é');
    expect(root.text).toBe('<raw>');
  });

  it('negeert DOCTYPE-declaraties (geen entiteiten van buiten)', () => {
    const root = parseXml('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>');
    expect(root.text).toBe('&e;');
  });
});

describe('readXlsx', () => {
  it('leest gedeelde en inline teksten, getallen en meerdere bladen', () => {
    const data = makeXlsx([
      {
        name: 'Blad1',
        rows: {
          1: {
            A: { text: 'Gedeelde tekst', shared: true },
            B: 'Inline & zo',
            C: { number: 46000 },
          },
        },
      },
      { name: 'Blad2', rows: { 2: { B: 'Tweede' } } },
    ]);
    const sheets = readXlsx(data);
    expect(sheets.map((s) => s.name)).toEqual(['Blad1', 'Blad2']);
    const row = sheets[0]?.rows.get(1);
    expect(row?.get(1)?.text).toBe('Gedeelde tekst');
    expect(row?.get(2)?.text).toBe('Inline & zo');
    expect(row?.get(3)?.number).toBe(46000);
    expect(sheets[1]?.rows.get(2)?.get(2)?.text).toBe('Tweede');
  });

  it('geeft vulkleuren, ook themakleuren met tint', () => {
    const data = makeXlsx(
      [
        {
          name: 'B',
          rows: { 1: { A: { text: 'geel', fill: 1 }, B: { text: 'thema', fill: 2 }, C: 'geen' } },
        },
      ],
      [{ rgb: 'FFFF00' }, { theme: 4, tint: 0.5 }],
      ['000000', 'FFFFFF', '44546A', 'E7E6E6', '4472C4'],
    );
    const row = readXlsx(data)[0]?.rows.get(1);
    expect(row?.get(1)?.fill).toBe('#FFFF00');
    expect(row?.get(2)?.fill).toBe(`#${applyTint('4472C4', 0.5)}`);
    expect(row?.get(3)?.fill).toBeNull();
  });

  it('vult samengevoegde cellen met de inhoud van de cel linksboven', () => {
    const data = makeXlsx([{ name: 'B', rows: { 1: { B: 'Vakantie' } }, merges: ['B1:D1'] }]);
    const row = readXlsx(data)[0]?.rows.get(1);
    expect([2, 3, 4].map((c) => row?.get(c)?.text)).toEqual(['Vakantie', 'Vakantie', 'Vakantie']);
  });

  it('meldt een kapot bestand begrijpelijk', () => {
    expect(() => readXlsx(new TextEncoder().encode('geen zip'))).toThrow(
      'Geen geldig Excel-bestand (.xlsx)',
    );
  });

  it('rekent celverwijzingen en tinten om', () => {
    expect(cellRef('D6')).toEqual({ row: 6, col: 4 });
    expect(cellRef('AA10')).toEqual({ row: 10, col: 27 });
    expect(applyTint('000000', 0.5)).toBe('808080');
    expect(applyTint('FFFFFF', -0.5)).toBe('808080');
  });
});
