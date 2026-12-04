// Minimale XML-lezer voor de onderdelen van een .xlsx (werkblad, gedeelde
// teksten, stijlen, thema). Geen DTD's of entiteitsdefinities: die worden
// genegeerd, dus geen XXE. Namespace-voorvoegsels worden weggelaten ("a:srgbClr"
// wordt "srgbClr").

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Directe tekst van dit element (zonder die van kinderen). */
  text: string;
}

const ENTITIES: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, ent: string) => {
    if (ent[0] === '#') {
      const code =
        ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : Number(ent.slice(1));
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[ent.toLowerCase()] ?? match;
  });
}

function localName(name: string): string {
  const i = name.indexOf(':');
  return i === -1 ? name : name.slice(i + 1);
}

const TOKEN =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<(\/?)([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Leest een XML-document en geeft het hoofdelement. */
export function parseXml(source: string): XmlNode {
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  let last = 0;
  TOKEN.lastIndex = 0;

  for (let m = TOKEN.exec(source); m; m = TOKEN.exec(source)) {
    const current = stack[stack.length - 1] ?? root;
    if (m.index > last) current.text += decode(source.slice(last, m.index));
    last = TOKEN.lastIndex;

    const [token, cdata, closing, rawName, rawAttrs, selfClosing] = m;
    if (cdata !== undefined) {
      current.text += cdata;
      continue;
    }
    if (!rawName || token.startsWith('<!') || token.startsWith('<?')) continue;

    const name = localName(rawName);
    if (closing) {
      // Sluit tot en met het bijbehorende element (verdraagt slordige XML).
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]?.name === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const attrs: Record<string, string> = {};
    ATTR.lastIndex = 0;
    for (let a = ATTR.exec(rawAttrs ?? ''); a; a = ATTR.exec(rawAttrs ?? '')) {
      attrs[localName(a[1] ?? '')] = decode(a[2] ?? a[3] ?? '');
    }
    const node: XmlNode = { name, attrs, children: [], text: '' };
    current.children.push(node);
    if (!selfClosing) stack.push(node);
  }

  const first = root.children[0];
  if (!first) throw new Error('Leeg XML-document');
  return first;
}

export function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return node?.children.find((c) => c.name === name);
}

export function childrenNamed(node: XmlNode | undefined, name: string): XmlNode[] {
  return node ? node.children.filter((c) => c.name === name) : [];
}

/** Alle tekst van een element en zijn nakomelingen, in volgorde. */
export function deepText(node: XmlNode, skip: string[] = []): string {
  if (skip.includes(node.name)) return '';
  return node.text + node.children.map((c) => deepText(c, skip)).join('');
}
