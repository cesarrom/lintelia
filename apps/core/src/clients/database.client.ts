import postgres, { type Sql } from 'postgres';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { acceptPlainValues, OpenedValue, parseMark, SEAL_MARK } from '@repo/lintelia/entities/tenant';
import * as schema from '../entities';
import { env } from '../constants';
import { KeyRing } from '../crypto/key-ring';
import { kmsFromEnv, type KeyManagement } from '../crypto/kms';
import { isSealed } from '../crypto/seal';

/**
 * Database access.
 *
 * Two pools, neither of them privileged:
 *  - `app` connects as `lintelia_app`: every table it touches is filtered by row level security on `app.tenant_id`.
 *  - `platform` connects as `lintelia_platform`: tenant directory and staff accounts only (no tenant data grants).
 *
 * `tenantDatabase(tenantId)` returns a drizzle instance whose every statement runs in its own short transaction that
 * starts with `set_config('app.tenant_id', tenantId, true)` (transaction-local). Explicit `db.transaction()` blocks set
 * it once at BEGIN. This keeps the autocommit behaviour the services were written for while guaranteeing that the
 * tenant can never leak between requests sharing a pooled connection.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DriverClient = Pick<Sql, 'unsafe' | 'begin' | 'options'>;
type Statement = { unsafe: (query: string, params?: any[], options?: any) => postgres.PendingQuery<any> };

const setTenant = (tx: postgres.TransactionSql, tenantId: string) =>
  tx`select set_config('app.tenant_id', ${tenantId}, true)`;

/**
 * What leaves for Postgres and what comes back (docs/architecture/encryption.md): parameters of sealed columns (marked
 * by their column type) are sealed with the institution's key, sealed values in results are opened. Statements without
 * either cost nothing, and institutions whose keys cannot be had get an error, never plain data at rest.
 */
function sealing(tenantId: string, keys: KeyRing) {
  const sealParams = async (params: any[] | undefined) => {
    if (!params?.some((p) => typeof p === 'string' && p.startsWith(SEAL_MARK))) return params;
    const sealer = await keys.sealer(tenantId);
    return params.map((p) => {
      if (typeof p !== 'string' || !p.startsWith(SEAL_MARK)) return p;
      const { kind, column, text } = parseMark(p);
      const sealed = sealer.seal(kind, column, text);
      return kind === 'j' ? JSON.stringify(sealed) : sealed;
    });
  };
  const openCell = async (value: unknown) => {
    const { kind, what, text } = await keys.open(tenantId, value as string);
    return new OpenedValue(what, kind === 'j' ? JSON.parse(text) : text);
  };
  const openRows = async (rows: any) => {
    for (const row of rows) {
      const cells = Array.isArray(row) ? row.entries() : Object.entries(row);
      for (const [key, value] of cells) if (isSealed(value)) (row as any)[key] = await openCell(value);
    }
    return rows;
  };

  /** A postgres-js statement runner as drizzle uses it: awaited directly, or through `.values()`; run once, lazily. */
  return (run: (query: string, params: any[] | undefined, options: any, asValues: boolean) => Promise<any>) => (query: string, params?: any[], options?: any) => {
    const go = async (asValues: boolean) => {
      try {
        return await openRows(await run(query, await sealParams(params), options, asValues));
      } catch (error) {
        // drizzle writes the parameters into the error it throws: they are people's data, and errors are logged.
        if (params?.length) params.splice(0, params.length, '(not shown)');
        throw error;
      }
    };
    let promise: Promise<any> | undefined;
    const lazy = () => (promise ??= go(false));
    return {
      values: () => go(true),
      then: (onFulfilled: any, onRejected: any) => lazy().then(onFulfilled, onRejected),
      catch: (onRejected: any) => lazy().catch(onRejected),
      finally: (onFinally: any) => lazy().finally(onFinally),
    };
  };
}

/** A postgres-js look-alike exposing exactly what drizzle's postgres-js session uses. */
export function tenantScopedClient(sql: Sql, tenantId: string, keys: KeyRing): DriverClient {
  if (!UUID_RE.test(tenantId)) {
    throw new Error(`Invalid tenant id: ${tenantId}`);
  }
  const sealed = sealing(tenantId, keys);
  const statement = async (tx: Statement, query: string, params: any[] | undefined, options: any, asValues: boolean) => {
    const pending = tx.unsafe(query, params, options);
    return asValues ? await pending.values() : await pending;
  };
  /** The same inside a transaction (and its savepoints). */
  const inside = (tx: postgres.TransactionSql): postgres.TransactionSql => ({
    options: sql.options,
    unsafe: sealed((query, params, options, asValues) => statement(tx, query, params, options, asValues)),
    savepoint: (...args: any[]) => {
      const fn = args[args.length - 1] as (sp: postgres.TransactionSql) => unknown;
      const body = (sp: postgres.TransactionSql) => fn(inside(sp));
      return args.length > 1 ? tx.savepoint(args[0], body as never) : tx.savepoint(body as never);
    },
  }) as unknown as postgres.TransactionSql;

  const client = {
    options: sql.options,
    unsafe: sealed((query, params, options, asValues) => sql.begin(async (tx) => {
      await setTenant(tx, tenantId);
      return statement(tx, query, params, options, asValues);
    })),
    begin(...args: any[]) {
      const fn = args[args.length - 1] as (tx: postgres.TransactionSql) => unknown;
      const options = args.length > 1 ? args[0] : undefined;
      const body = async (tx: postgres.TransactionSql) => {
        await setTenant(tx, tenantId);
        return fn(inside(tx));
      };
      return options ? sql.begin(options, body) : sql.begin(body);
    },
  };

  return client as unknown as DriverClient;
}

acceptPlainValues(env.ENCRYPTION_ACCEPT_PLAIN);

export function createDatabases(urls: { app: string; platform: string }, options: { kms?: KeyManagement } = {}) {
  const appSql = postgres(urls.app, { max: 10, onnotice: () => { } });
  // Keys are looked up on their own connections: a statement waiting for a key never holds one of the pool.
  const keySql = postgres(urls.app, { max: 3, onnotice: () => { } });
  const keys = new KeyRing(keySql, options.kms ?? kmsFromEnv());
  const platformSql = postgres(urls.platform, { max: 5, onnotice: () => { } });

  const platform = drizzle({ client: platformSql, schema });
  const tenantCache = new Map<string, TenantDatabase>();

  const forTenant = (tenantId: string): TenantDatabase => {
    let db = tenantCache.get(tenantId);
    if (!db) {
      db = drizzle({ client: tenantScopedClient(appSql, tenantId, keys) as Sql, schema });
      tenantCache.set(tenantId, db);
    }
    return db;
  };

  return {
    platform,
    forTenant,
    /** Data keys of institutions. */
    keys,
    /** LISTEN on a channel of the platform database (cache invalidation across API instances). */
    listen(channel: string, onMessage: (payload: string) => void) {
      return platformSql.listen(channel, onMessage);
    },
    notify(channel: string, payload = '') {
      return platformSql.notify(channel, payload);
    },
    async close() {
      await Promise.all([appSql.end({ timeout: 5 }), keySql.end({ timeout: 5 }), platformSql.end({ timeout: 5 })]);
    },
  };
}

export type PlatformDatabase = PostgresJsDatabase<typeof schema>;
export type TenantDatabase = PostgresJsDatabase<typeof schema>;
export type Databases = ReturnType<typeof createDatabases>;
