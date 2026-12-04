import { strToU8, zipSync } from 'fflate';

// Bouwt een minimaal .xlsx-bestand voor tests (zonder echte agendagegevens).

export interface TestCell {
  text?: string;
  number?: number;
  /** Index in `fills` (0 = geen vulling). */
  fill?: number;
  /** Via sharedStrings in plaats van inline. */
  shared?: boolean;
}

export interface TestSheet {
  name: string;
  /** Rij (vanaf 1) → kolomletter → cel of tekst. */
  rows: Record<number, Record<string, TestCell | string>>;
  merges?: string[];
}

export interface TestFill {
  rgb?: string;
  theme?: number;
  tint?: number;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function makeXlsx(
  sheets: TestSheet[],
  fills: TestFill[] = [],
  theme?: string[],
): Uint8Array {
  const shared: string[] = [];
  const files: Record<string, Uint8Array> = {};

  // Stijl i+1 gebruikt fill i+2 (0 en 1 zijn verplicht "none" en "gray125").
  const fillXml = fills
    .map((f) => {
      const attrs = f.rgb
        ? `rgb="FF${f.rgb}"`
        : `theme="${f.theme ?? 0}"${f.tint ? ` tint="${f.tint}"` : ''}`;
      return `<fill><patternFill patternType="solid"><fgColor ${attrs}/><bgColor indexed="64"/></patternFill></fill>`;
    })
    .join('');
  const xfXml = fills
    .map((_, i) => `<xf numFmtId="0" fontId="0" fillId="${i + 2}" borderId="0" applyFill="1"/>`)
    .join('');
  files['xl/styles.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fills count="${fills.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fillXml}</fills>` +
      `<cellXfs count="${fills.length + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>${xfXml}</cellXfs></styleSheet>`,
  );

  if (theme) {
    const names = [
      'dk1',
      'lt1',
      'dk2',
      'lt2',
      'accent1',
      'accent2',
      'accent3',
      'accent4',
      'accent5',
      'accent6',
    ];
    const clr = theme
      .map((hex, i) => `<a:${names[i]}><a:srgbClr val="${hex}"/></a:${names[i]}>`)
      .join('');
    files['xl/theme/theme1.xml'] = strToU8(
      `<?xml version="1.0"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="t">${clr}</a:clrScheme></a:themeElements></a:theme>`,
    );
  }

  sheets.forEach((sheet, si) => {
    const rowXml = Object.entries(sheet.rows)
      .map(([r, cols]) => {
        const cells = Object.entries(cols)
          .map(([col, raw]) => {
            const cell: TestCell = typeof raw === 'string' ? { text: raw } : raw;
            const s = cell.fill ? ` s="${cell.fill}"` : '';
            const ref = `${col}${r}`;
            if (cell.number !== undefined) return `<c r="${ref}"${s}><v>${cell.number}</v></c>`;
            if (cell.text === undefined) return `<c r="${ref}"${s}/>`;
            if (cell.shared) {
              shared.push(cell.text);
              return `<c r="${ref}"${s} t="s"><v>${shared.length - 1}</v></c>`;
            }
            return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(cell.text)}</t></is></c>`;
          })
          .join('');
        return `<row r="${r}">${cells}</row>`;
      })
      .join('');
    const merges = sheet.merges?.length
      ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
      : '';
    files[`xl/worksheets/sheet${si + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData>${merges}</worksheet>`,
    );
  });

  files['xl/sharedStrings.xml'] = strToU8(
    `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared
      .map(
        (t) =>
          `<si><r><t>${esc(t.slice(0, 3))}</t></r><r><t xml:space="preserve">${esc(t.slice(3))}</t></r></si>`,
      )
      .join('')}</sst>`,
  );
  files['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
      .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
  );
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join('')}</Relationships>`,
  );
  files['[Content_Types].xml'] = strToU8('<?xml version="1.0"?><Types/>');
  return zipSync(files);
}
