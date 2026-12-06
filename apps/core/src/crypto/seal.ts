import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Sealing with an institution's data key: AES-256-GCM under a key derived for one purpose (HKDF-SHA-256), bound to the
 * institution, the key version and what the value is (additional data). A sealed value cannot be moved to another
 * column, another institution or passed off as something else.
 *
 *   enc:v1:<key version>:<kind>:<what>:<base64url(iv 12 | tag 16 | ciphertext)>
 */
export const SEALED_PREFIX = 'enc:v1:';
const SEALED = /^enc:v1:(\d{1,6}):([jt]):([a-z0-9_.-]{1,120}):([A-Za-z0-9_-]+)$/;

export class SealError extends Error { }
/** Sealed with a version of the key this process does not know (yet). */
export class UnknownKeyVersion extends SealError { constructor(readonly version: number) { super(`The data key version ${version} is not known`); } }

export interface SealKey { version: number; key: Buffer }
export type Kind = 'j' | 't';

const derived = new WeakMap<Buffer, Map<string, Buffer>>();
/** The key of one purpose. */
export function subkey(key: Buffer, purpose: string): Buffer {
  let keys = derived.get(key);
  if (!keys) derived.set(key, keys = new Map());
  let sub = keys.get(purpose);
  if (!sub) keys.set(purpose, sub = Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), `lintelia/v1/${purpose}`, 32)));
  return sub;
}
const aad = (tenantId: string, version: number, kind: string, what: string, bound: string) => Buffer.from(`lintelia|v1|${tenantId}|${version}|${kind}|${what}|${bound}`);

/** `bound`: what else it belongs to (the path of a file). */
export function sealBytes(tenantId: string, { version, key }: SealKey, kind: string, what: string, plain: Uint8Array, bound = ''): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', subkey(key, what), iv);
  cipher.setAAD(aad(tenantId, version, kind, what, bound));
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}
export function openBytes(tenantId: string, { version, key }: SealKey, kind: string, what: string, sealed: Uint8Array, bound = ''): Buffer {
  const buffer = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength);
  if (buffer.length < 28) throw new SealError('Not a sealed value');
  try {
    const decipher = createDecipheriv('aes-256-gcm', subkey(key, what), buffer.subarray(0, 12));
    decipher.setAAD(aad(tenantId, version, kind, what, bound));
    decipher.setAuthTag(buffer.subarray(12, 28));
    return Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]);
  } catch {
    throw new SealError(`A sealed value (${what}) does not open: it was altered, or belongs elsewhere`);
  }
}

export const isSealed = (value: unknown): value is string => typeof value === 'string' && value.startsWith(SEALED_PREFIX);

export function sealText(tenantId: string, key: SealKey, kind: Kind, what: string, plain: string): string {
  return `${SEALED_PREFIX}${key.version}:${kind}:${what}:${sealBytes(tenantId, key, kind, what, Buffer.from(plain, 'utf8')).toString('base64url')}`;
}
export function parseSealed(sealed: string): { version: number; kind: Kind; what: string; bytes: Buffer } {
  const match = SEALED.exec(sealed);
  if (!match) throw new SealError('Not a sealed value');
  return { version: Number(match[1]), kind: match[2] as Kind, what: match[3], bytes: Buffer.from(match[4], 'base64url') };
}

/** A word as the search index holds it: the same word gives the same token, only with the institution's key. */
export const blindToken = (key: Buffer, scope: string, word: string) => createHmac('sha256', subkey(key, `index.${scope}`)).update(word).digest('base64url').slice(0, 16);

export const fingerprint = (key: Buffer, scope: string, value: string) => createHmac('sha256', subkey(key, `fingerprint.${scope}`)).update(value).digest('hex');

/** Words (and their beginnings, from two letters) of a text, normalised. */
export function searchWords(text: string, prefixes: boolean): string[] {
  const words = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!prefixes) return [...new Set(words.map((w) => w.slice(0, 24)))];
  const out = new Set<string>();
  for (const word of words.slice(0, 60)) for (let n = 2; n <= Math.min(24, word.length); n++) out.add(word.slice(0, n));
  for (const word of words) if (word.length === 1) out.add(word);
  return [...out];
}
