import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { clientNotifications, sysKeyValues, tenants, users } from '../src/entities';
import { KeyRing } from '../src/crypto/key-ring';
import { MemoryKms } from '../src/crypto/kms';
import { openBytes, parseSealed, sealBytes, sealText, searchWords, SealError } from '../src/crypto/seal';
import { sealedColumns } from '../src/crypto/inventory';
import { sealedSerde } from '../src/crypto/journal';
import { productionProblems } from '../src/compliance/production';
import { publicMessage } from '../src/http/respond';
import { env } from '../src/constants';
import { ownerSql, resetTestData, testDatabases, testKms, testUrls } from './support/databases';
import postgres from 'postgres';

const key = { version: 1, key: randomBytes(32) };

describe('sealing', () => {
  test('opens with the same key, institution, kind and column; with anything else it does not', () => {
    const sealed = sealText('tenant-a', key, 'j', 'cases.data', '{"a":1}');
    expect(sealed).toStartWith('enc:v1:1:j:cases.data:');
    const { bytes, what, kind, version } = parseSealed(sealed);
    expect(openBytes('tenant-a', key, kind, what, bytes).toString()).toBe('{"a":1}');
    expect(version).toBe(1);
    for (const attempt of [
      () => openBytes('tenant-b', key, kind, what, bytes), () => openBytes('tenant-a', { version: 1, key: randomBytes(32) }, kind, what, bytes),
      () => openBytes('tenant-a', key, 't', what, bytes), () => openBytes('tenant-a', key, kind, 'cases.results', bytes), () => openBytes('tenant-a', { ...key, version: 2 }, kind, what, bytes),
      () => { const b = Buffer.from(bytes); b[b.length - 1] ^= 1; return openBytes('tenant-a', key, kind, what, b); }, () => openBytes('tenant-a', key, kind, what, bytes.subarray(0, 20)),
    ]) expect(attempt).toThrow(SealError);
  });
  test('the same value is never sealed the same way twice; a file is bound to where it is kept', () => {
    expect(new Set(Array.from({ length: 200 }, () => sealText('t', key, 't', 'a.b', 'same'))).size).toBe(200);
    const file = sealBytes('t', key, 'f', 'file', Buffer.from('pdf'), 'clean/t/files/1');
    expect(openBytes('t', key, 'f', 'file', file, 'clean/t/files/1').toString()).toBe('pdf');
    expect(() => openBytes('t', key, 'f', 'file', file, 'clean/t/files/2')).toThrow(SealError);
  });
  test('words to search by', () => {
    expect(searchWords('Crédit: Ada  LOVELACE (12)', false)).toEqual(['credit', 'ada', 'lovelace', '12']);
    expect(searchWords('Ada B', true)).toEqual(['ad', 'ada', 'b']);
  });
});

describe('data keys of institutions', () => {
  const databases = testDatabases();
  const made: string[] = [];
  const tenant = async (domain: string) => {
    const [row] = await databases.platform.insert(tenants).values({ name: domain, domain, pallette: { primary: '#000000', secondary: '#111111', accent: '#222222' } } as never).returning();
    made.push(row.id);
    return row.id;
  };
  let a: string;
  let b: string;
  beforeAll(async () => { await resetTestData(); a = await tenant('enc-a'); b = await tenant('enc-b'); });
  afterAll(async () => { await databases.close(); });

  test('services read and write plain values; Postgres only ever sees sealed ones, also in transactions and savepoints', async () => {
    const db = databases.forTenant(a);
    const [row] = await db.insert(sysKeyValues).values({ key: 'k', value: 'Quetzal', createdBy: 'me' }).returning();
    expect(row.value).toBe('Quetzal');
    await db.transaction(async (tx) => {
      await tx.update(sysKeyValues).set({ value: 'Second' }).where(eq(sysKeyValues.id, row.id));
      await tx.transaction(async (inner) => { const [seen] = await inner.select().from(sysKeyValues); expect(seen.value).toBe('Second'); });
    });
    expect((await db.select({ v: sysKeyValues.value }).from(sysKeyValues))[0].v).toBe('Second');
    const sql = ownerSql();
    const [raw] = await sql`select value from sys_key_values where id = ${row.id}`;
    await sql.end();
    expect(raw.value).toStartWith('enc:v1:1:t:sys_key_values.value:');
  });

  test('each institution its own key: what one sealed is not read by another, nor in another column, nor plain', async () => {
    const [row] = await databases.forTenant(b).insert(sysKeyValues).values({ key: 'k', value: 'Theirs', createdBy: 'me' }).returning();
    const sql = ownerSql();
    const [mine] = await sql`select value from sys_key_values where tenant_id = ${a}`;
    const read = () => databases.forTenant(b).select().from(sysKeyValues).where(eq(sysKeyValues.id, row.id)).then((r) => r[0].value, (e) => String(e.cause?.message ?? e.message));
    await sql`update sys_key_values set value = ${mine.value} where id = ${row.id}`;
    expect(await read()).toContain('does not open');
    await sql`update sys_key_values set value = 'planted' where id = ${row.id}`;
    expect(await read()).toContain('is not sealed');
    await sql.end();
  });

  test('a key service that is down: what is in memory goes on for a while, nothing is ever written plain', async () => {
    const kms = new MemoryKms();
    const sql = postgres(testUrls.app, { max: 2, onnotice: () => undefined });
    const ring = new KeyRing(sql, kms, 30);
    const c = await tenant('enc-c');
    const sealer = await ring.sealer(c);
    const sealed = sealer.seal('t', 'x.y', 'hello');
    kms.down = true;
    await Bun.sleep(40);
    expect((await ring.open(c, sealed)).text).toBe('hello');
    const fresh = new KeyRing(sql, kms);
    await expect(fresh.sealer(c)).rejects.toThrow('KMS is unavailable');
    // Refused (disabled by whoever owns the key): at once, not after a while.
    const unwrap = kms.unwrap.bind(kms);
    kms.unwrap = async () => { throw Object.assign(new Error('disabled'), { name: 'DisabledException' }); };
    await Bun.sleep(40);
    await expect(ring.open(c, sealed)).rejects.toThrow('disabled');
    kms.unwrap = unwrap;
    kms.down = false;
    expect((await fresh.open(c, sealed)).text).toBe('hello');
    // Asked once per version, however many want it at once.
    const before = kms.calls.unwrap;
    const third = new KeyRing(sql, kms);
    await Promise.all(Array.from({ length: 20 }, () => third.open(c, sealed)));
    expect(kms.calls.unwrap).toBe(before + 1);
    // Rotated elsewhere: a process that does not know the new version fetches it.
    expect(await fresh.rotate(c, 'admin@c')).toBe(2);
    const newer = (await fresh.sealer(c)).seal('t', 'x.y', 'newer');
    expect(newer).toStartWith('enc:v1:2:');
    expect((await third.open(c, newer)).text).toBe('newer');
    expect((await fresh.open(c, sealed)).text).toBe('hello');
    // Search and fingerprints outlive rotations.
    expect((await fresh.sealer(c)).tokens('cases', 'Ada', false)).toEqual((await ring.sealer(c)).tokens('cases', 'Ada', false));
    // Shredded: nothing opens any more.
    await fresh.shred(c, await fresh.wrappingKeys(c));
    await expect(new KeyRing(sql, kms).open(c, sealed)).rejects.toThrow();
    await sql.end();
  });

  test('the journal of an execution: sealed, and entries of before are still read', async () => {
    const serde = sealedSerde<any>(databases.keys, await databases.keys.sealer(a));
    const bytes = serde.serialize({ iban: 'secret' });
    expect(new TextDecoder().decode(bytes)).not.toContain('secret');
    expect(serde.deserialize(bytes)).toEqual({ iban: 'secret' });
    expect(serde.deserialize(new TextEncoder().encode('{"old":1}'))).toEqual({ old: 1 });
    expect(serde.deserialize(serde.serialize(undefined))).toBeUndefined();
    expect(() => serde.deserialize(new TextEncoder().encode(sealText(a, { version: 1, key: randomBytes(32) }, 'j', 'journal', '{}')))).toThrow(SealError);
  });

  test('an error never carries the values of the statement that failed', async () => {
    const [user] = await databases.forTenant(a).insert(users).values({ kind: 'client', email: 'x@enc.example', name: 'X' } as never).returning();
    const error = await databases.forTenant(a).insert(clientNotifications).values({ clientId: '00000000-0000-0000-0000-000000000000', title: 'Salary 5400' }).then(() => null, (e) => e as Error);
    expect(user.id).toBeTruthy();
    expect(error!.message).not.toContain('Salary');
    expect(publicMessage(error, 'Failed to notify')).toBe('Failed to notify');
    expect(testKms.calls.generate).toBeGreaterThan(1);
  });

  test('what must be sealed is: decisions, cases, answers, messages, notices, the institution\'s workflows', () => {
    const columns = sealedColumns().map((c) => `${c.table}.${c.column}`);
    expect(columns.length).toBeGreaterThanOrEqual(48);
    for (const c of ['decision_models.draft', 'decision_versions.model', 'decision_reviews.model', 'decision_evaluations.inputs', 'decision_evaluations.results', 'decision_evaluations.trace', 'cases.data', 'cases.results', 'cases.title', 'cases.applicant_name', 'tasks.response', 'tasks.screen', 'case_parties.data', 'case_records.data', 'case_notices.body', 'client_profiles.attributes', 'client_records.data', 'client_notifications.title', 'client_devices.token', 'inbound_events.data', 'live_messages.payload', 'event_outbox.payload', 'audit_events.details', 'workflow_versions.yaml', 'sys_workflows.yaml', 'sys_form_answers.value', 'data_requests.result']) expect(columns).toContain(c);
  });
});

describe('a deployment that may hold customer information', () => {
  const good = { ...env, NODE_ENV: 'production', HOST: 'https://api.x', WEB_URL: 'https://x', DATABASE_URL: 'postgres://h/d?sslmode=verify-full', DATABASE_PLATFORM_URL: 'postgres://h/d?sslmode=require', REDIS_URL: 'rediss://r', RESTATE_ENDPOINT: 'https://r', RESTATE_ADMIN_ENDPOINT: 'https://r', RESTATE_IDENTITY_KEYS: ['publickeyv1_x'], SCANNER_URL: 'https://s', SANITIZER_URL: 'https://s', KMS_ENDPOINT: '', AWS_REGION: 'us-east-1', ENCRYPTION_ACCEPT_PLAIN: false, AUTH_JWT_SECRET: 'x'.repeat(40), EMAIL_PROVIDER: 'smtp' as const, SMTP_SECURE: true, WEBHOOK_ALLOW_PRIVATE_URLS: false, FAULT_DIR: undefined, PUSH_URL: 'https://exp.host' };
  test('everything encrypted in transit and at rest, keys in the United States', () => {
    expect(productionProblems(good as never, { DATA_ENCRYPTION_KEY: 'x' })).toEqual([]);
  });
  test('anything less does not start', () => {
    for (const [change, message] of [[{ HOST: 'http://api.x' }, 'HOST'], [{ DATABASE_URL: 'postgres://h/d' }, 'DATABASE_URL'], [{ REDIS_URL: 'redis://r' }, 'REDIS_URL'], [{ RESTATE_IDENTITY_KEYS: [] }, 'RESTATE_IDENTITY_KEYS'], [{ KMS_ENDPOINT: 'http://localhost:9413' }, 'KMS_ENDPOINT'], [{ AWS_REGION: 'eu-west-1' }, 'United States'], [{ ENCRYPTION_ACCEPT_PLAIN: true }, 'ENCRYPTION_ACCEPT_PLAIN'], [{ EMAIL_PROVIDER: 'outbox' }, 'EMAIL_PROVIDER'], [{ WEBHOOK_ALLOW_PRIVATE_URLS: true }, 'WEBHOOK_ALLOW_PRIVATE_URLS']] as const) {
      expect(productionProblems({ ...good, ...change } as never, { DATA_ENCRYPTION_KEY: 'x' }).join('\n')).toContain(message);
    }
    expect(productionProblems(good as never, {}).join()).toContain('DATA_ENCRYPTION_KEY');
  });
});
