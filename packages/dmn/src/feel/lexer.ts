/** FEEL lexer. Names are single words here: the parser joins the words of a known name (`Monthly Income`). */
export type TokenType = 'name' | 'number' | 'string' | 'temporal' | 'op' | 'eof';

export interface Token {
  type: TokenType;
  /** Source text (for strings and temporals: the decoded value). */
  text: string;
  start: number;
  end: number;
}

export class FeelSyntaxError extends Error {
  constructor(message: string, readonly position: number, readonly source: string) {
    super(position >= source.length ? `${message} at the end of "${abbreviate(source)}"` : `${message} at position ${position + 1} of "${abbreviate(source)}"`);
  }
}
const abbreviate = (s: string) => (s.length > 80 ? `${s.slice(0, 77)}…` : s);

const NAME_START = /[\p{L}_$]/u;
const NAME_PART = /[\p{L}\p{N}\p{M}_$]/u;
const OPERATORS = ['**', '..', '<=', '>=', '!=', '->', '+', '-', '*', '/', '=', '<', '>', '(', ')', '[', ']', '{', '}', ',', ':', '.', '?', "'", '@', '%', '&', '#', '!', '|', '~', '^', '\\', ';', '`', '€', '£'];
const SPACE = /[\s\u200B\uFEFF]/u;

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const fail = (message: string, at = i): never => { throw new FeelSyntaxError(message, at, source); };

  const readString = (): string => {
    const open = i;
    i += 1;
    let out = '';
    for (; ;) {
      if (i >= source.length) fail('Unfinished text (a closing " is missing)', open);
      const c = source[i];
      if (c === '"') { i += 1; return out; }
      if (c !== '\\') { out += c; i += 1; continue; }
      const e = source[i + 1];
      const simple: Record<string, string> = { n: '\n', r: '\r', t: '\t', '"': '"', "'": "'", '\\': '\\', '/': '/' };
      if (e !== undefined && e in simple) { out += simple[e]; i += 2; continue; }
      const hex = e === 'u' ? /^[0-9a-fA-F]{4}/.exec(source.slice(i + 2)) : e === 'U' ? /^[0-9a-fA-F]{6}/.exec(source.slice(i + 2)) : null;
      if (hex && parseInt(hex[0], 16) <= 0x10ffff) { out += String.fromCodePoint(parseInt(hex[0], 16)); i += 2 + hex[0].length; continue; }
      // Anything else keeps its backslash (regular expressions are written without doubling it).
      out += c; i += 1;
    }
  };

  while (i < source.length) {
    const c = source[i];
    if (SPACE.test(c)) { i += 1; continue; }
    if (source.startsWith('//', i)) { while (i < source.length && source[i] !== '\n') i += 1; continue; }
    if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) fail('Unfinished comment');
      i = end + 2;
      continue;
    }
    const start = i;
    if (c === '"') { const text = readString(); tokens.push({ type: 'string', text, start, end: i }); continue; }
    if (c === '@') {
      let j = i + 1;
      while (j < source.length && SPACE.test(source[j])) j += 1;
      if (source[j] === '"') { i = j; const text = readString(); tokens.push({ type: 'temporal', text, start, end: i }); continue; }
    }
    const number = /^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(i));
    if (number) {
      let text = number[0];
      // `1e` belongs to a name only when a letter follows without being an exponent: "2nd" is not a number.
      i += text.length;
      if (i < source.length && NAME_START.test(source[i])) fail(`Unexpected "${source[i]}" after the number ${text}`);
      tokens.push({ type: 'number', text, start, end: i });
      continue;
    }
    const point = String.fromCodePoint(source.codePointAt(i)!);
    if (NAME_START.test(point)) {
      while (i < source.length) {
        const p = String.fromCodePoint(source.codePointAt(i)!);
        if (!NAME_PART.test(p)) break;
        i += p.length;
      }
      tokens.push({ type: 'name', text: source.slice(start, i), start, end: i });
      continue;
    }
    // Typographic comparison signs, as pasted from documents.
    const alias: Record<string, string> = { '≤': '<=', '≥': '>=', '≠': '!=' };
    if (point in alias) { i += point.length; tokens.push({ type: 'op', text: alias[point], start, end: i }); continue; }
    const op = OPERATORS.find((o) => source.startsWith(o, i));
    if (!op) fail(`Unexpected character "${point}"`);
    i += op!.length;
    tokens.push({ type: 'op', text: op!, start, end: i });
  }
  tokens.push({ type: 'eof', text: '', start: source.length, end: source.length });
  return tokens;
}

/** The token texts of a name, used to recognise it in expressions whatever the spacing. */
export function nameTokens(name: string): string[] {
  const out: string[] = [];
  // Digits inside names ("Q1 2024", "Tier 1") are their own tokens.
  for (const t of tokenize(name)) if (t.type !== 'eof') out.push(t.text);
  return out;
}

export const normalizeName = (name: string) => name.trim().replace(/[\s\u200B\uFEFF]+/gu, ' ');
