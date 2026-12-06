import type { Sql, TransactionSql } from 'postgres';
import type { KeyManagement } from './kms';
import { blindToken, fingerprint, openBytes, parseSealed, sealBytes, sealText, searchWords, UnknownKeyVersion, type Kind, type SealKey } from './seal';

/**
 * The data keys of institutions (docs/architecture/encryption.md): each has its own, in versions, wrapped by its own
 * key of the key management service and kept in `tenant_keys`. Opened keys stay in memory for a while, never on disk.
 */
const TTL_MS = 5 * 60_000;

/** Sealed files begin with this; files of before are read as they are. */
const FILE_MAGIC = Buffer.from('LEF1');
export const FILE_OVERHEAD = 8 + 28;
export const isSealedFile = (bytes: Buffer) => bytes.length >= FILE_OVERHEAD && bytes.subarray(0, 4).equals(FILE_MAGIC);

const REVOKED = new Set(['DisabledException', 'KMSInvalidStateException', 'AccessDeniedException', 'NotFoundException', 'IncorrectKeyException', 'InvalidCiphertextException']);

export interface KeyVersionInfo { version: number; kmsKeyId: string; status: 'active' | 'retired'; createdAt: Date; createdBy: string | null }

interface Loaded { active: SealKey; versions: Map<number, Buffer>; at: number }

/** What can be sealed and opened for one institution, at once (the keys are in memory). */
export class TenantSealer {
  constructor(readonly tenantId: string, private readonly loaded: () => Loaded) { }
  get version() { return this.loaded().active.version; }
  private key(version: number): SealKey {
    const key = this.loaded().versions.get(version);
    if (!key) throw new UnknownKeyVersion(version);
    return { version, key };
  }
  seal(kind: Kind, what: string, plain: string) { return sealText(this.tenantId, this.loaded().active, kind, what, plain); }
  open(sealed: string) {
    const { version, kind, what, bytes } = parseSealed(sealed);
    return { kind, what, text: openBytes(this.tenantId, this.key(version), kind, what, bytes).toString('utf8') };
  }
  /** magic(4) | version(4) | sealed, bound to where the file is kept. */
  sealFile(path: string, plain: Uint8Array): Buffer {
    const active = this.loaded().active;
    const head = Buffer.alloc(8);
    FILE_MAGIC.copy(head);
    head.writeUInt32BE(active.version, 4);
    return Buffer.concat([head, sealBytes(this.tenantId, active, 'f', 'file', plain, path)]);
  }
  openFile(path: string, sealed: Buffer): Buffer { return openBytes(this.tenantId, this.key(sealed.readUInt32BE(4)), 'f', 'file', sealed.subarray(8), path); }
  /** A value as a keyed hash: to find it again without storing it. Outlives rotations. */
  fingerprint(scope: string, value: string) {
    const { versions } = this.loaded();
    return fingerprint(versions.get(Math.min(...versions.keys()))!, scope, value);
  }
  /** Tokens to find a text by its words without storing them. Of the first version of the key: they outlive rotations. */
  tokens(scope: string, text: string, prefixes: boolean) {
    const { versions } = this.loaded();
    const key = versions.get(Math.min(...versions.keys()))!;
    return searchWords(text, prefixes).map((w) => blindToken(key, scope, w));
  }
}

export class KeyRing {
  private readonly cache = new Map<string, Loaded>();
  private readonly loading = new Map<string, Promise<Loaded>>();

  constructor(private readonly sql: Sql, readonly kms: KeyManagement, private readonly ttlMs = TTL_MS) { }

  private context(tenantId: string) { return { 'lintelia:tenant': tenantId, 'lintelia:use': 'tenant-data' }; }

  private asTenant<T>(tenantId: string, run: (tx: TransactionSql) => Promise<T>): Promise<T> {
    return this.sql.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${tenantId}, true)`;
      return run(tx);
    }) as Promise<T>;
  }

  private rows(tx: TransactionSql) {
    return tx<Array<{ version: number; kms_key_id: string; wrapped: string; status: 'active' | 'retired'; created_at: Date; created_by: string | null }>>`
      select version, kms_key_id, wrapped, status, created_at, created_by from tenant_keys order by version`;
  }

  async sealer(tenantId: string): Promise<TenantSealer> {
    await this.load(tenantId);
    return new TenantSealer(tenantId, () => {
      const loaded = this.cache.get(tenantId);
      if (!loaded) throw new UnknownKeyVersion(0);
      return loaded;
    });
  }

  /** Open a value sealed by any process, however recently the key was rotated. */
  async open(tenantId: string, sealed: string) {
    const sealer = await this.sealer(tenantId);
    try { return sealer.open(sealed); } catch (error) {
      if (!(error instanceof UnknownKeyVersion)) throw error;
      await this.load(tenantId, true);
      return sealer.open(sealed);
    }
  }

  async sealFile(tenantId: string, path: string, plain: Uint8Array) { return (await this.sealer(tenantId)).sealFile(path, plain); }
  async openFile(tenantId: string, path: string, bytes: Buffer): Promise<Buffer> {
    if (!isSealedFile(bytes)) return bytes;
    const sealer = await this.sealer(tenantId);
    try { return sealer.openFile(path, bytes); } catch (error) {
      if (!(error instanceof UnknownKeyVersion)) throw error;
      await this.load(tenantId, true);
      return sealer.openFile(path, bytes);
    }
  }

  refresh(tenantId: string) { return this.load(tenantId, true); }
  forget(tenantId: string) { this.cache.delete(tenantId); }

  private load(tenantId: string, force = false): Promise<Loaded> {
    const known = this.cache.get(tenantId);
    if (known && !force && Date.now() - known.at < this.ttlMs) return Promise.resolve(known);
    let pending = this.loading.get(tenantId);
    if (!pending) {
      pending = this.fetch(tenantId).then((loaded) => {
        this.cache.set(tenantId, loaded);
        return loaded;
      }).catch((error) => {
        // A key service that does not answer for a moment does not stop an institution whose keys are in memory. One that
        // says no (disabled, deleted, no longer allowed) does, at once.
        if (known && !force && !REVOKED.has((error as Error).name) && Date.now() - known.at < this.ttlMs * 6) { known.at += this.ttlMs / 5; return known; }
        if (REVOKED.has((error as Error).name)) this.cache.delete(tenantId);
        throw error;
      }).finally(() => this.loading.delete(tenantId));
      this.loading.set(tenantId, pending);
    }
    return pending;
  }

  private async fetch(tenantId: string): Promise<Loaded> {
    let rows = await this.asTenant(tenantId, (tx) => this.rows(tx));
    if (!rows.length) {
      await this.create(tenantId, null);
      rows = await this.asTenant(tenantId, (tx) => this.rows(tx));
    }
    const known = this.cache.get(tenantId);
    const versions = new Map<number, Buffer>();
    for (const row of rows) versions.set(row.version, known?.versions.get(row.version) ?? await this.kms.unwrap(row.kms_key_id, row.wrapped, this.context(tenantId)));
    // A cached key proves nothing about today's access to it: the active one is asked for again.
    const active = rows.findLast((r) => r.status === 'active') ?? rows.at(-1)!;
    if (known) versions.set(active.version, await this.kms.unwrap(active.kms_key_id, active.wrapped, this.context(tenantId)));
    return { active: { version: active.version, key: versions.get(active.version)! }, versions, at: Date.now() };
  }

  /** The first key of an institution, or the next version. One writer at a time. */
  private create(tenantId: string, by: string | null, rotate = false) {
    return this.asTenant(tenantId, async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${`tenant-keys:${tenantId}`}, 0))`;
      const rows = await this.rows(tx);
      if (rows.length && !rotate) return;
      if (!(await tx`select 1 from tenants where id = ${tenantId}`).length) throw new Error('The institution does not exist');
      const kmsKeyId = rows.at(-1)?.kms_key_id ?? await this.kms.createKey(`Lintelia: data of institution ${tenantId}`, { tenant: tenantId, purpose: 'tenant-data' });
      if (rows.length) await this.kms.rotate(kmsKeyId);
      const { plaintext, wrapped } = await this.kms.generateDataKey(kmsKeyId, this.context(tenantId));
      plaintext.fill(0);
      await tx`update tenant_keys set status = 'retired' where status = 'active'`;
      await tx`insert into tenant_keys (version, kms_key_id, wrapped, status, created_by) values (${(rows.at(-1)?.version ?? 0) + 1}, ${kmsKeyId}, ${wrapped}, 'active', ${by})`;
    });
  }

  /** A new version of the institution's data key: what is written from now on uses it, what was written still opens. */
  async rotate(tenantId: string, by: string | null): Promise<number> {
    await this.create(tenantId, by, true);
    return (await this.load(tenantId, true)).active.version;
  }

  async versions(tenantId: string): Promise<KeyVersionInfo[]> {
    await this.load(tenantId);
    const rows = await this.asTenant(tenantId, (tx) => this.rows(tx));
    return rows.map((r) => ({ version: r.version, kmsKeyId: r.kms_key_id, status: r.status, createdAt: r.created_at, createdBy: r.created_by }));
  }

  /** The wrapping keys of an institution (to shred them once it is deleted). */
  async wrappingKeys(tenantId: string): Promise<string[]> {
    const rows = await this.asTenant(tenantId, (tx) => this.rows(tx));
    return [...new Set(rows.map((r) => r.kms_key_id))];
  }

  /** Crypto-shredding: what is left of an institution anywhere (backups, replicas, journals) can never be opened again. */
  async shred(tenantId: string, kmsKeyIds: string[], days = 7): Promise<Array<{ key: string; deletedAt: Date | null }>> {
    const out = [];
    for (const key of kmsKeyIds) out.push({ key, deletedAt: await this.kms.scheduleDeletion(key, days) });
    this.forget(tenantId);
    return out;
  }
}
