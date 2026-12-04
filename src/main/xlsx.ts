import { unzipSync } from 'fflate';
import { child, childrenNamed, deepText, parseXml, type XmlNode } from './xml';

// Leest een .xlsx-werkmap: tekst van elke cel en de vulkleur (ook themakleuren
// met tint), want de kleuren in de jaarplanning hebben betekenis.

export interface XlsxCell {
  text: string;
  /** Getal als de cel een getal bevat (bijv. een Excel-datum). */
  number: number | null;
  /** Vulkleur als "#RRGGBB", of null. */
  fill: string | null;
}

export interface XlsxSheet {
  name: string;
  /** Rij (vanaf 1) → kolom (vanaf 1) → cel. */
  rows: Map<number, Map<number, XlsxCell>>;
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_PART_BYTES = 50 * 1024 * 1024;

/** Standaardpalet voor "indexed" kleuren (0–63). */
const INDEXED = [
  '000000',
  'FFFFFF',
  'FF0000',
  '00FF00',
  '0000FF',
  'FFFF00',
  'FF00FF',
  '00FFFF',
  '000000',
  'FFFFFF',
  'FF0000',
  '00FF00',
  '0000FF',
  'FFFF00',
  'FF00FF',
  '00FFFF',
  '800000',
  '008000',
  '000080',
  '808000',
  '800080',
  '008080',
  'C0C0C0',
  '808080',
  '9999FF',
  '993366',
  'FFFFCC',
  'CCFFFF',
  '660066',
  'FF8080',
  '0066CC',
  'CCCCFF',
  '000080',
  'FF00FF',
  'FFFF00',
  '00FFFF',
  '800080',
  '800000',
  '008080',
  '0000FF',
  '00CCFF',
  'CCFFFF',
  'CCFFCC',
  'FFFF99',
  '99CCFF',
  'FF99CC',
  'CC99FF',
  'FFCC99',
  '3366FF',
  '33CCCC',
  '99CC00',
  'FFCC00',
  'FF9900',
  'FF6600',
  '666699',
  '969696',
  '003366',
  '339966',
  '003300',
  '333300',
  '993300',
  '993366',
  '333399',
  '333333',
];

/** "D6" → { row: 6, col: 4 } */
export function cellRef(ref: string): { row: number; col: number } | null {
  const m = /^([A-Z]+)(\d+)$/.exec(ref.toUpperCase());
  if (!m) return null;
  let col = 0;
  for (const ch of m[1] ?? '') col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]), col };
}

function rgbToHsl(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `${f(0)}${f(8)}${f(4)}`.toUpperCase();
}

/** Excel-tint: < 0 donkerder, > 0 lichter (op de HSL-helderheid). */
export function applyTint(hex: string, tint: number): string {
  if (!tint) return hex.toUpperCase();
  const [h, s, l] = rgbToHsl(hex);
  const lum = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  return hslToRgb(h, s, Math.max(0, Math.min(1, lum)));
}

interface Parts {
  get(path: string): string | undefined;
}

function readParts(data: Uint8Array): Parts {
  if (data.byteLength > MAX_FILE_BYTES) throw new Error('Bestand is groter dan 20 MB');
  let total = 0;
  const files = unzipSync(data, {
    filter: (file) => {
      if (!/^(xl\/|\[Content_Types\])/.test(file.name) || !/\.(xml|rels)$/.test(file.name)) {
        return false;
      }
      total += file.originalSize;
      if (file.originalSize > MAX_PART_BYTES || total > 4 * MAX_PART_BYTES) {
        throw new Error('Bestand is onverwacht groot (uitgepakt)');
      }
      return true;
    },
  });
  const decoder = new TextDecoder('utf-8');
  return {
    get: (path) => {
      const bytes = files[path];
      return bytes ? decoder.decode(bytes) : undefined;
    },
  };
}

function themeColors(parts: Parts): string[] {
  const xml = parts.get('xl/theme/theme1.xml');
  if (!xml) return [];
  const scheme = findDeep(parseXml(xml), 'clrScheme');
  if (!scheme) return [];
  const colors = scheme.children.map((c) => {
    const srgb = child(c, 'srgbClr')?.attrs.val;
    const sys = child(c, 'sysClr')?.attrs.lastClr;
    return (srgb ?? sys ?? '000000').toUpperCase();
  });
  // Excel nummert thema's als lt1, dk1, lt2, dk2, accent1…; het schema als dk1, lt1, dk2, lt2.
  const [dk1, lt1, dk2, lt2, ...rest] = colors;
  return [lt1 ?? 'FFFFFF', dk1 ?? '000000', lt2 ?? 'FFFFFF', dk2 ?? '000000', ...rest];
}

function findDeep(node: XmlNode, name: string): XmlNode | undefined {
  if (node.name === name) return node;
  for (const c of node.children) {
    const found = findDeep(c, name);
    if (found) return found;
  }
  return undefined;
}

function resolveColor(node: XmlNode | undefined, theme: string[]): string | null {
  if (!node) return null;
  const { rgb, theme: themeIndex, indexed, tint } = node.attrs;
  let hex: string | undefined;
  if (rgb) hex = rgb.length === 8 ? rgb.slice(2) : rgb;
  else if (themeIndex !== undefined) hex = theme[Number(themeIndex)];
  else if (indexed !== undefined) hex = INDEXED[Number(indexed)];
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return null;
  return `#${applyTint(hex, tint ? Number(tint) : 0)}`;
}

/** Vulkleur per stijlindex (cellXfs). */
function styleFills(parts: Parts, theme: string[]): (string | null)[] {
  const xml = parts.get('xl/styles.xml');
  if (!xml) return [];
  const styles = parseXml(xml);
  const fills = childrenNamed(child(styles, 'fills'), 'fill').map((fill) => {
    const pattern = child(fill, 'patternFill');
    if (!pattern || !pattern.attrs.patternType || pattern.attrs.patternType === 'none') return null;
    return resolveColor(child(pattern, 'fgColor'), theme);
  });
  return childrenNamed(child(styles, 'cellXfs'), 'xf').map(
    (xf) => fills[Number(xf.attrs.fillId ?? 0)] ?? null,
  );
}

function sharedStrings(parts: Parts): string[] {
  const xml = parts.get('xl/sharedStrings.xml');
  if (!xml) return [];
  // rPh = fonetische hulptekst (Japans); niet meenemen.
  return childrenNamed(parseXml(xml), 'si').map((si) => deepText(si, ['rPh', 'phoneticPr']));
}

function sheetPaths(parts: Parts): { name: string; path: string }[] {
  const workbook = parts.get('xl/workbook.xml');
  const rels = parts.get('xl/_rels/workbook.xml.rels');
  if (!workbook || !rels) throw new Error('Geen geldig Excel-bestand (workbook ontbreekt)');
  const targets = new Map(
    childrenNamed(parseXml(rels), 'Relationship').map((r) => [r.attrs.Id, r.attrs.Target ?? '']),
  );
  return childrenNamed(child(parseXml(workbook), 'sheets'), 'sheet').map((s) => {
    const target = targets.get(s.attrs.id) ?? '';
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    return { name: s.attrs.name ?? '', path };
  });
}

function readSheet(xml: string, strings: string[], fills: (string | null)[]) {
  const rows = new Map<number, Map<number, XlsxCell>>();
  const root = parseXml(xml);
  for (const row of childrenNamed(child(root, 'sheetData'), 'row')) {
    for (const c of childrenNamed(row, 'c')) {
      const ref = cellRef(c.attrs.r ?? '');
      if (!ref) continue;
      const type = c.attrs.t;
      const v = child(c, 'v')?.text;
      let text = '';
      let number: number | null = null;
      if (type === 's') text = strings[Number(v)] ?? '';
      else if (type === 'inlineStr') text = deepText(child(c, 'is') ?? c, ['rPh']);
      else if (type === 'str' || type === 'e') text = v ?? '';
      else if (type === 'b') text = v === '1' ? 'WAAR' : 'ONWAAR';
      else if (v !== undefined) {
        number = Number(v);
        text = v;
      }
      const fill = fills[Number(c.attrs.s ?? 0)] ?? null;
      if (!text && !fill) continue;
      let cols = rows.get(ref.row);
      if (!cols) rows.set(ref.row, (cols = new Map()));
      cols.set(ref.col, { text, number: Number.isFinite(number) ? number : null, fill });
    }
  }

  // Samengevoegde cellen: de inhoud van de cel linksboven geldt voor het hele gebied.
  for (const mc of childrenNamed(child(root, 'mergeCells'), 'mergeCell')) {
    const [a, b] = (mc.attrs.ref ?? '').split(':');
    const from = cellRef(a ?? '');
    const to = cellRef(b ?? '');
    const source = from ? rows.get(from.row)?.get(from.col) : undefined;
    if (!from || !to || !source) continue;
    for (let r = from.row; r <= to.row; r++) {
      for (let col = from.col; col <= to.col; col++) {
        if (r === from.row && col === from.col) continue;
        let cols = rows.get(r);
        if (!cols) rows.set(r, (cols = new Map()));
        if (!cols.get(col)?.text) cols.set(col, { ...source });
      }
    }
  }
  return rows;
}

/** Leest alle werkbladen uit een .xlsx-bestand. */
export function readXlsx(data: Uint8Array): XlsxSheet[] {
  let parts: Parts;
  try {
    parts = readParts(data);
  } catch (e) {
    const msg = (e as Error).message;
    throw new Error(msg.startsWith('Bestand') ? msg : 'Geen geldig Excel-bestand (.xlsx)', {
      cause: e,
    });
  }
  const theme = themeColors(parts);
  const fills = styleFills(parts, theme);
  const strings = sharedStrings(parts);
  return sheetPaths(parts).flatMap(({ name, path }) => {
    const xml = parts.get(path);
    return xml ? [{ name, rows: readSheet(xml, strings, fills) }] : [];
  });
}
