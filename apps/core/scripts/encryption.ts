/**
 * The data of institutions and its keys (docs/architecture/encryption.md):
 *
 *   bun run encryption status             how much of each sealed column is sealed, with which version of the key
 *   bun run encryption seal [tenant]      seal what is not yet (an existing installation; what is sealed is left alone)
 *   bun run encryption reseal [tenant]    after a rotation: seal again what earlier versions of the key sealed
 *
 * Maintenance, as the owner of the database: the application may not rewrite what is append-only. Values only change
 * their form, row by row, in small transactions; it can be stopped and started again.
 */
import postgres from 'postgres';
import { createDatabases } from '../src/clients/database.client';
import { sealedColumns } from '../src/crypto/inventory';
import { isSealed, parseSealed } from '../src/crypto/seal';
import { caseTokens } from '../src/engine/case-repository';

const [command = 'status', only] = process.argv.slice(2);
const ownerUrl = process.env.DATABASE_OWNER_URL;
if (!ownerUrl) throw new Error('DATABASE_OWNER_URL is needed');
const owner = postgres(ownerUrl, { max: 2, onnotice: () => undefined });
const databases = createDatabases({ app: process.env.DATABASE_URL!, platform: process.env.DATABASE_PLATFORM_URL! });
const EMPTY = new Set(['{}', '[]']);
const BATCH = 200;

async function walk(tenantId: string, plainOnly: boolean, visit: (c: ReturnType<typeof sealedColumns>[number], id: string, value: unknown) => Promise<string | null>) {
  let changed = 0;
  for (const c of sealedColumns()) {
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const rows = await owner.unsafe(`select id, "${c.column}" as value from "${c.table}" where tenant_id = $1 and id > $2 and "${c.column}" is not null${plainOnly ? ` and "${c.column}"::text not like '${c.kind === 'j' ? '"' : ''}enc:v1:%' and "${c.column}"::text not in ('{}', '[]')` : ''} order by id limit ${BATCH}`, [tenantId, after]);
      if (!rows.length) break;
      for (const row of rows) {
        const next = await visit(c, row.id, row.value);
        if (next === null) continue;
        // Only if it is still what was read: the application goes on meanwhile.
        const before = c.kind === 'j' ? JSON.stringify(row.value) : row.value;
        const done = await owner.unsafe(`update "${c.table}" set "${c.column}" = $1${c.kind === 'j' ? '::text::jsonb' : ''} where id = $2 and tenant_id = $3 and "${c.column}" = $4${c.kind === 'j' ? '::text::jsonb' : ''}`, [c.kind === 'j' ? JSON.stringify(next) : next, row.id, tenantId, before]);
        changed += done.count;
      }
      after = rows.at(-1)!.id;
    }
  }
  return changed;
}

const tenants = (await owner`select id, domain from tenants order by domain`).filter((t) => !only || t.domain === only || t.id === only);
if (only && !tenants.length) throw new Error(`No institution "${only}"`);

if (command === 'status') {
  const count: Record<string, { plain: number; sealed: Record<number, number> }> = {};
  for (const t of tenants) {
    await walk(t.id, false, async (c, _id, value) => {
      const entry = (count[`${c.table}.${c.column}`] ??= { plain: 0, sealed: {} });
      if (isSealed(value)) { const { version } = parseSealed(value); entry.sealed[version] = (entry.sealed[version] ?? 0) + 1; } else if (!(c.kind === 'j' && EMPTY.has(JSON.stringify(value)))) entry.plain += 1;
      return null;
    });
  }
  for (const [column, { plain, sealed }] of Object.entries(count)) console.log(`${column.padEnd(36)} ${plain ? `NOT SEALED ${plain}` : 'sealed'}  ${Object.entries(sealed).map(([v, n]) => `v${v}: ${n}`).join(', ')}`);
  if (Object.values(count).some((c) => c.plain)) process.exitCode = 1;
} else if (command === 'seal' || command === 'reseal') {
  for (const t of tenants) {
    const sealer = await databases.keys.sealer(t.id);
    const changed = await walk(t.id, command === 'seal', async (c, _id, value) => {
      const column = `${c.table}.${c.column}`;
      if (isSealed(value)) {
        if (command !== 'reseal' || parseSealed(value).version === sealer.version) return null;
        const { text, what } = sealer.open(value);
        if (what !== column) throw new Error(`${column} holds a value of ${what}`);
        return sealer.seal(c.kind, column, text);
      }
      const text = c.kind === 'j' ? JSON.stringify(value) : String(value);
      return c.kind === 'j' && EMPTY.has(text) ? null : sealer.seal(c.kind, column, text);
    });
    // Cases of before are found by their words again.
    let indexed = 0;
    for (const row of await owner`select id, title, applicant_name from cases where tenant_id = ${t.id} and search_index = '{}'`) {
      const open = (v: string | null) => (isSealed(v) ? sealer.open(v).text : v);
      const tokens = await caseTokens(databases, t.id, open(row.title) ?? '', open(row.applicant_name));
      if (tokens.length) { await owner`update cases set search_index = ${tokens} where id = ${row.id}`; indexed += 1; }
    }
    if (changed || indexed) console.log(`${t.domain}: ${changed} values sealed with version ${sealer.version} of its key${indexed ? `, ${indexed} cases indexed` : ''}`);
  }
  console.log(`${command} done: ${tenants.length} institution${tenants.length === 1 ? '' : 's'}, ${sealedColumns().length} columns`);
} else {
  console.error('usage: bun run encryption status | seal [tenant] | reseal [tenant]');
  process.exitCode = 1;
}
await owner.end();
await databases.close();
export {};
