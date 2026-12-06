import { crc32, deflateSync } from 'node:zlib';

/** PNG files drawn here: the app's icon and splash, in the institution's colour with its initials. */

// 5×7 letters, one row per character of base 32 (5 bits).
const FONT: Record<string, string> = {
  A: 'EHHVHHH', B: 'UHHUHHU', C: 'EHGGGHE', D: 'UHHHHHU', E: 'VGGUGGV', F: 'VGGUGGG', G: 'EHGNHHE', H: 'HHHVHHH', I: 'E44444E', J: '72222IC', K: 'HIKOKIH', L: 'GGGGGGV', M: 'HRLLHHH', N: 'HPLLJHH', O: 'EHHHHHE', P: 'UHHUGGG', Q: 'EHHHLID',
  R: 'UHHUKIH', S: 'EHGE1HE', T: 'V444444', U: 'HHHHHHE', V: 'HHHHHA4', W: 'HHHLLRH', X: 'HHA4AHH', Y: 'HHA4444', Z: 'V1248GV', 0: 'EHJLPHE', 1: '4C4444E', 2: 'EH1248V', 3: 'V2421HE', 4: '26AIV22', 5: 'VGU11HE', 6: '68GUHHE', 7: 'V124888', 8: 'EHHEHHE', 9: 'EHHF12C',
};
const rows = (letter: string) => [...(FONT[letter] ?? FONT.O)].map((c) => parseInt(c, 32));

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body) >>> 0, 8 + data.length);
  return out;
}

const rgb = (hex: string): [number, number, number] => { const m = /^#?([0-9a-f]{6})$/i.exec(hex) ?? [null, '2563eb']; return [0, 2, 4].map((i) => parseInt(m[1]!.slice(i, i + 2), 16)) as [number, number, number]; };

/** A square of `size` pixels: background (or transparent), initials in white, centred, over a share of the width. */
export function monogram(size: number, color: string, initials: string, options: { transparent?: boolean; share?: number } = {}): Uint8Array {
  const letters = [...initials.toUpperCase().replace(/[^A-Z0-9]/g, '')].slice(0, 2);
  const glyphs = (letters.length ? letters : ['O']).map(rows);
  const columns = glyphs.length * 5 + (glyphs.length - 1);
  const cell = Math.floor((size * (options.share ?? 0.46)) / Math.max(columns, 7));
  const left = Math.floor((size - cell * columns) / 2);
  const top = Math.floor((size - cell * 7) / 2);
  const [r, g, b] = rgb(color);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = Math.floor((y - top) / cell);
    // A soft diagonal light, so that it does not look flat.
    for (let x = 0; x < size; x++) {
      const at = y * (size * 4 + 1) + 1 + x * 4;
      const column = Math.floor((x - left) / cell);
      const glyph = Math.floor(column / 6);
      const bit = column % 6;
      const ink = row >= 0 && row < 7 && column >= 0 && column < columns && bit < 5 && (glyphs[glyph][row] >> (4 - bit)) & 1;
      if (ink) raw.set([255, 255, 255, 255], at);
      else if (!options.transparent) { const light = Math.round(((size - x + size - y) / (2 * size)) * 26 - 8); raw.set([r, g, b].map((v) => Math.max(0, Math.min(255, v + light))).concat(255), at); }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
}
