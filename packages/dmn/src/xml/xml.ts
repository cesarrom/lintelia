/**
 * A small XML reader and writer for DMN files. No DTDs and no entities beyond the five of XML: nothing to expand,
 * nothing to fetch.
 */
export interface XmlNode { name: string; local: string; attributes: Record<string, string>; children: XmlNode[]; text: string }

export class XmlError extends Error { }

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (all, e: string) => {
  if (e[0] === '#') {
    const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    if (!(code > 0 && code <= 0x10ffff)) throw new XmlError(`Invalid character reference ${all}`);
    return String.fromCodePoint(code);
  }
  if (!Object.prototype.hasOwnProperty.call(ENTITIES, e)) throw new XmlError(`Unknown entity ${all}`);
  return ENTITIES[e];
});

export function parseXml(source: string): XmlNode {
  if (source.length > 10_000_000) throw new XmlError('The file is larger than 10 MB');
  let i = 0;
  const root: XmlNode = { name: '', local: '', attributes: {}, children: [], text: '' };
  const stack = [root];
  const until = (end: string, what: string) => { const j = source.indexOf(end, i); if (j < 0) throw new XmlError(`Unfinished ${what}`); const s = source.slice(i, j); i = j + end.length; return s; };
  while (i < source.length) {
    const top = stack[stack.length - 1];
    if (source[i] !== '<') { const j = source.indexOf('<', i); const end = j < 0 ? source.length : j; top.text += decode(source.slice(i, end)); i = end; continue; }
    if (source.startsWith('<?', i)) { until('?>', 'declaration'); continue; }
    if (source.startsWith('<!--', i)) { until('-->', 'comment'); continue; }
    if (source.startsWith('<![CDATA[', i)) { i += 9; top.text += until(']]>', 'CDATA section'); continue; }
    if (source.startsWith('<!', i)) throw new XmlError('Document type declarations are not accepted');
    if (source.startsWith('</', i)) {
      i += 2;
      const name = until('>', 'tag').trim();
      if (stack.length < 2 || stack[stack.length - 1].name !== name) throw new XmlError(`Unexpected closing tag </${name}>`);
      stack.pop();
      continue;
    }
    const m = /^<([A-Za-z_][\w.:-]*)/.exec(source.slice(i, i + 300));
    if (!m) throw new XmlError('Not an XML file');
    i += m[0].length;
    const node: XmlNode = { name: m[1], local: m[1].split(':').pop()!, attributes: {}, children: [], text: '' };
    const attr = /\s*(?:([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')|(\/?>))/y;
    for (; ;) {
      attr.lastIndex = i;
      const a = attr.exec(source);
      if (!a) throw new XmlError(`Malformed tag <${node.name}>`);
      i = attr.lastIndex;
      if (a[4]) { top.children.push(node); if (a[4] === '>') { stack.push(node); if (stack.length > 200) throw new XmlError('Nested too deeply'); } break; }
      const name = a[1].split(':').pop()!;
      if (!a[1].startsWith('xmlns')) Object.defineProperty(node.attributes, name, { value: decode(a[2] ?? a[3] ?? ''), enumerable: true, configurable: true, writable: true });
      else if (top === root) Object.defineProperty(node.attributes, a[1], { value: a[2] ?? a[3] ?? '', enumerable: true, configurable: true, writable: true });
    }
  }
  if (stack.length !== 1 || root.children.length !== 1) throw new XmlError('Not an XML file');
  return root.children[0];
}

export const child = (node: XmlNode | undefined, local: string) => node?.children.find((c) => c.local === local);
export const childrenOf = (node: XmlNode | undefined, local: string) => node?.children.filter((c) => c.local === local) ?? [];

export const escapeXml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export type Out = { tag: string; attributes?: Record<string, string | number | boolean | undefined>; children?: Array<Out | null | false>; text?: string };
export function writeXml(node: Out, indent = ''): string {
  const attributes = Object.entries(node.attributes ?? {}).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => ` ${k}="${escapeXml(String(v)).replace(/\n/g, '&#10;')}"`).join('');
  const children = (node.children ?? []).filter((c): c is Out => !!c);
  if (node.text !== undefined) return `${indent}<${node.tag}${attributes}>${escapeXml(node.text)}</${node.tag}>`;
  if (!children.length) return `${indent}<${node.tag}${attributes}/>`;
  return `${indent}<${node.tag}${attributes}>\n${children.map((c) => writeXml(c, `${indent}  `)).join('\n')}\n${indent}</${node.tag}>`;
}
