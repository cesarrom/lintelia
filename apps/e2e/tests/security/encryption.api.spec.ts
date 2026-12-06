import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { connect as connectTcp } from 'node:net';
import { join } from 'node:path';
import type postgres from 'postgres';
import { test, expect } from '../../support/test';
import { Api, expectForbidden, expectStatus } from '../../support/api';
import { addClient, createTenant, deleteTenant } from '../../support/factories';
import { fakeRecords } from '../../support/fakes';
import { withOwnerDb } from '../../support/infra';
import { prepareInstitution, waitForCase, type Institution } from '../../support/scenario';
import { pdfBytes, uploadForRequest } from '../../support/uploads';
import { MEMBERS, openTask, publishModel, startCase } from '../../support/decisions';

/**
 * ENC-01 … ENC-05: an institution's data is encrypted with its own key before it is stored: in the database, in files,
 * in the log of running workflows, in Redis. Canaries go in through the API; none may be found anywhere.
 */
const CANARY = 'Quetzalcoatlus';
const ROOT = join(import.meta.dirname, '../../../..');
let inst: Institution;
let designer: Api;
let systems: Api;
let client: Awaited<ReturnType<typeof addClient>>;
let caseId: string;

const model = () => ({
  name: 'Vault', conduct: { use: 'internal' }, inputs: [{ id: 'a', name: 'Amount', type: 'number' }, { id: 'n', name: 'Note', type: 'string' }],
  decisions: [{ id: 'd', name: 'Route', requires: { inputs: ['a', 'n'] }, logic: { kind: 'table', hitPolicy: 'F', inputs: [{ id: 'c1', expression: 'Amount' }], outputs: [{ id: 'o', name: 'Route', type: 'string' }], rules: [{ id: 'r1', when: ['> 5'], then: [`"${CANARY} route"`] }, { id: 'r2', when: ['-'], then: ['"small"'] }] } }],
});
const workflow = () => JSON.stringify({
  schemaVersion: '1', name: 'Vault', description: "e2e", version: 1, triggers: [], caseTitle: `${CANARY} {{input.note}}`,
  inputs: [{ id: 'email', name: 'email', type: 'string' }, { id: 'amount', name: 'amount', type: 'number', required: true }, { id: 'note', name: 'note', type: 'string' }],
  steps: [
    { id: 'start', name: 'Start', type: 'start', events: [{ name: 'finished', next: ['decide'] }] },
    { id: 'decide', name: 'Decide', type: 'decision', config: { model: 'vault', inputs: { Amount: '= input.amount', Note: '= input.note' } }, events: [{ name: 'done', next: ['ask'] }] },
    { id: 'ask', name: 'Ask', type: 'client.request', config: { title: `${CANARY} request`, description: `${CANARY} why`, items: [{ key: 'answer', label: 'Answer', type: 'text' }, { key: 'proof', label: 'Proof', type: 'file' }] }, events: [{ name: 'completed', next: ['review'] }] },
    { id: 'review', name: 'Review', type: 'review', config: { title: `${CANARY} review`, description: `${CANARY} {{steps.decide.Route}}`, assignTo: { role: 'reviewer' }, sla: 'PT24H' }, events: [{ name: 'review_approved', next: ['keep'] }, { name: 'review_rejected', next: [] }] },
    { id: 'keep', name: 'Keep', type: 'case.update', config: { data: { kept: `${CANARY} kept` } }, events: [{ name: 'done', next: ['yes'] }] },
    { id: 'yes', name: 'Yes', type: 'case.decision', config: { status: 'approved', message: `${CANARY} message`, notifyApplicant: false }, events: [] },
  ],
});

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  inst = await prepareInstitution({ members: { ...MEMBERS } });
  designer = Api.as(inst.members.designer);
  systems = Api.as(inst.members.systems);
  client = await addClient(inst.bank);
  expectStatus(await designer.post('/decisions', { key: 'vault', model: model() }), 201);
  await publishModel(inst, 'vault', 1);
  expectStatus(await systems.post('/decisions/vault/evaluate', { inputs: { Amount: 9, Note: CANARY } }), 200);
  const saved = await designer.post('/workflows', { yaml: workflow() });
  expectStatus(saved, 201);
  expectStatus(await designer.post(`/workflows/${saved.body.id}/publish`), 200);
  caseId = await startCase(Api.as(inst.members.rm), saved.body.id, { email: client.email, amount: 50, note: `${CANARY}us note` });
  const mine = Api.as(client);
  await expect.poll(async () => (await mine.get('/me/requests')).body.length, { timeout: 20_000 }).toBeGreaterThan(0);
  const [request] = (await mine.get('/me/requests')).body;
  const uploaded = await uploadForRequest(mine, { taskId: request.id, itemKey: 'proof', name: 'proof.pdf', type: 'application/pdf', bytes: await pdfBytes(`${CANARY} document`, { trailer: CANARY }) });
  expect(uploaded.outcome?.status).toBe('available');
  expectStatus(await mine.post(`/me/requests/${request.id}/respond`, { response: { answer: `${CANARY} answer`, proof: [uploaded.outcome!.fileId] } }), 200);
  const task = await openTask(inst, caseId);
  expectStatus(await Api.as(inst.members.analyst).post(`/tasks/${task.id}/decision`, { decision: 'approve', reason: `${CANARY} reason` }), 200);
  await waitForCase(inst.bank.adminApi, caseId, (c) => c.status === 'approved', 30_000);
  expectStatus(await inst.bank.adminApi.post('/key-value', { key: 'vault', value: `${CANARY} value` }), [200, 201, 400, 404]);
});
test.afterAll(async () => { await deleteTenant(inst?.bank); });

/** Values of the keys of Redis that match. */
async function redisValues(pattern: string): Promise<string[]> {
  const socket = connectTcp(6380, 'localhost');
  const text = await new Promise<string>((resolve, reject) => {
    let out = '';
    socket.on('data', (d) => { out += d.toString(); });
    socket.on('error', reject);
    socket.write(`EVAL "local out={} for _,k in ipairs(redis.call('KEYS','${pattern}')) do out[#out+1]=redis.call('GET',k) end return out" 0\r\n`);
    setTimeout(() => resolve(out), 800);
  });
  socket.destroy();
  return text.split(/\r\n\$\d+\r\n/).slice(1);
}

const sealedColumns = async () => {
  const res = await inst.bank.adminApi.get('/security/encryption');
  expectStatus(res, 200);
  return (res.body.sealed as Array<{ table: string; columns: string[] }>).flatMap((t) => t.columns.map((column) => ({ table: t.table, column })));
};

test.describe('ENC-01 Encrypted before it is stored', { tag: ['@security', '@ENC-01'] }, () => {
  test('everybody who may see it reads it; the database holds none of it', async () => {
    const kase = await inst.bank.adminApi.get(`/cases/${caseId}`);
    expect(kase.body).toMatchObject({ title: expect.stringContaining(CANARY), data: expect.objectContaining({ kept: `${CANARY} kept`, note: `${CANARY}us note` }) });
    expect(JSON.stringify(kase.body)).toContain(`${CANARY} reason`);
    expect(JSON.stringify((await inst.bank.adminApi.get(`/decision-evaluations/cases/${caseId}`)).body)).toContain(`${CANARY} route`);
    expect(JSON.stringify((await inst.bank.adminApi.get(`/cases/${caseId}/timeline`)).body)).toContain(CANARY);

    await withOwnerDb(async (owner: postgres.Sql) => {
      const tables = await owner`select table_name from information_schema.columns where table_schema = 'public' and column_name = 'tenant_id' group by 1 order by 1`;
      expect(tables.length).toBeGreaterThan(30);
      const found: string[] = [];
      for (const { table_name: table } of tables) {
        const rows = await owner.unsafe(`select t::text as row from "${table}" t where tenant_id = $1 and t::text ilike $2 limit 1`, [inst.bank.tenant.id, `%${CANARY}%`]);
        if (rows.length) found.push(`${table}: ${rows[0].row.slice(0, 300)}`);
      }
      expect(found).toEqual([]);
    });
  });

  test('every column that is said to be sealed is, in every row', async () => {
    const columns = await sealedColumns();
    expect(columns.length).toBeGreaterThan(40);
    for (const must of ['decision_models.draft', 'decision_versions.model', 'decision_reviews.model', 'decision_evaluations.inputs', 'decision_evaluations.results', 'decision_evaluations.trace', 'cases.data', 'cases.title', 'tasks.response', 'audit_events.details', 'workflow_versions.yaml', 'client_records.data', 'case_notices.body', 'event_outbox.payload']) {
      expect(columns.map((c) => `${c.table}.${c.column}`)).toContain(must);
    }
    await withOwnerDb(async (owner: postgres.Sql) => {
      for (const { table, column } of columns) {
        const [{ plain, sealed }] = await owner.unsafe(`select count(*) filter (where v not like 'enc:v1:%' and v not in ('{}', '[]')) as plain, count(*) filter (where v like 'enc:v1:%:${table}.${column}:%') as sealed
          from (select trim(both '"' from "${column}"::text) as v from "${table}" where tenant_id = $1 and "${column}" is not null) x`, [inst.bank.tenant.id]);
        expect({ column: `${table}.${column}`, plain: Number(plain) }).toEqual({ column: `${table}.${column}`, plain: 0 });
        if (['cases', 'decision_versions', 'audit_events'].includes(table)) expect(Number(sealed), `${table}.${column}`).toBeGreaterThan(0);
      }
    });
  });

  test('nothing readable in the log of the workflow engine, in the files, nor in Redis', async () => {
    const query = async (sql: string) => (await (await fetch('http://localhost:9070/query', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query: sql }) })).json()) as { rows: any[] };
    const journal = await query(`SELECT raw, entry_type FROM sys_journal WHERE id IN (SELECT id FROM sys_invocation WHERE target_service_key = '${caseId}')`);
    expect(journal.rows.length).toBeGreaterThan(15);
    const text = journal.rows.map((r) => Buffer.from(r.raw ?? '', 'hex').toString('latin1')).join('\n');
    expect(text).not.toContain(CANARY);
    expect(text).toContain('enc:v1:');
    const promises = await query(`SELECT * FROM sys_promise WHERE service_key = '${caseId}'`);
    expect(promises.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(promises.rows)).not.toContain(CANARY);
    expect(JSON.stringify(promises.rows)).not.toContain(Buffer.from(CANARY).toString('hex'));

    const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : [p]; });
    const stored = files(join(ROOT, 'apps/core/.data/objects/clean', inst.bank.tenant.id));
    expect(stored.length).toBeGreaterThan(0);
    for (const path of stored) {
      const bytes = readFileSync(path);
      expect(bytes.subarray(0, 4).toString()).toBe('LEF1');
      expect(bytes.includes(Buffer.from('%PDF'))).toBe(false);
    }
    // The answer kept for a retry of the institution's systems.
    const created = await inst.bank.adminApi.post('/api-clients', { name: 'Decider', permissions: ['decisions:evaluate', 'decisions:read'] });
    const token = await Api.anonymous(inst.bank.key).post('/oauth/token', new URLSearchParams({ grant_type: 'client_credentials', client_id: created.body.clientId, client_secret: created.body.clientSecret }));
    const machine = Api.withToken(token.body.access_token, inst.bank.key).withHeaders({ 'Idempotency-Key': `${CANARY}-1` });
    const [first, again] = [await machine.post('/decisions/vault/evaluate', { inputs: { Amount: 9, Note: CANARY } }), await machine.post('/decisions/vault/evaluate', { inputs: { Amount: 9, Note: CANARY } })];
    expectStatus(first, 200);
    expect(again.body).toEqual(first.body);
    const kept = await redisValues('idem:*');
    expect(kept.some((v) => v.includes('enc:v1:'))).toBe(true);
    expect(kept.join('\n')).not.toContain(CANARY);
  });

  test('cases are found by the words of what nobody can read', async () => {
    const found = async (search: string) => (await inst.bank.adminApi.get(`/cases?search=${encodeURIComponent(search)}`)).body.map((c: any) => c.id);
    expect(await found(CANARY)).toContain(caseId);
    expect(await found('quetzal')).toContain(caseId);
    expect(await found('QUETZALCOATLUSUS note')).toContain(caseId);
    expect(await found('quetzal something else')).not.toContain(caseId);
    expect(await found('coatlus')).not.toContain(caseId);
  });

  test('answers are not kept nor framed, and errors say nothing of what they were about', async () => {
    const res = await fetch(`http://localhost:8000/cases/${caseId}`, { headers: { Authorization: `Bearer ${inst.members.rm.token}`, 'X-Tenant': inst.bank.key } });
    expect(Object.fromEntries(['cache-control', 'x-content-type-options', 'referrer-policy', 'x-frame-options'].map((h) => [h, res.headers.get(h)]))).toEqual({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' });
    const failed = await inst.bank.adminApi.get('/cases?applicantId=not-a-uuid');
    expect(failed.status).toBe(500);
    expect(failed.body.error).not.toMatch(/select |params|from /);
  });
});

test.describe('ENC-02 Each institution has its own key', { tag: ['@security', '@ENC-02'] }, () => {
  test('what one sealed never opens for another; altered data is refused, not shown', async () => {
    const other = await createTenant();
    try {
      const mine = (await inst.bank.adminApi.get('/security/encryption')).body.wrappingKey.arn;
      const theirs = (await other.adminApi.get('/security/encryption')).body.wrappingKey.arn;
      expect(mine).not.toBe(theirs);
      const keys = await fakeRecords<any[]>('kms', '/keys');
      expect(keys.filter((k) => k.tags.tenant === other.tenant.id)).toMatchObject([{ enabled: true, rotation: true }]);

      expectStatus(await other.adminApi.post('/decisions', { key: 'vault', model: model() }), 201);
      await withOwnerDb(async (owner: postgres.Sql) => {
        const [{ draft }] = await owner`select draft from decision_models where tenant_id = ${inst.bank.tenant.id} and key = 'vault'`;
        const [{ draft: own }] = await owner`select draft from decision_models where tenant_id = ${other.tenant.id} and key = 'vault'`;
        await owner`update decision_models set draft = ${owner.json(draft)} where tenant_id = ${other.tenant.id} and key = 'vault'`;
        const res = await other.adminApi.get('/decisions/vault');
        expect(res.status).toBe(500);
        expect(res.body.error).toContain('does not open');
        expect(JSON.stringify(res.body)).not.toContain(CANARY);
        await owner`update decision_models set draft = ${owner.json(own)} where tenant_id = ${other.tenant.id} and key = 'vault'`;
        expectStatus(await other.adminApi.get('/decisions/vault'), 200);
        // The key itself, taken along: wrapped for the other institution, the key service refuses it.
        const [key] = await owner`select wrapped, kms_key_id from tenant_keys where tenant_id = ${inst.bank.tenant.id} and version = 1`;
        await owner`insert into tenant_keys (tenant_id, version, kms_key_id, wrapped, status) values (${other.tenant.id}, 2, ${key.kms_key_id}, ${key.wrapped}, 'retired')`;
        expectStatus(await other.adminApi.post('/security/encryption/rotate'), 500);
        await owner`delete from tenant_keys where tenant_id = ${other.tenant.id} and kms_key_id = ${key.kms_key_id}`;
      });
    } finally { await deleteTenant(other); }
  });

  test('an institution that leaves takes its key with it: nothing that is left can be opened', async () => {
    const leaving = await createTenant();
    const arn = (await leaving.adminApi.get('/security/encryption')).body.wrappingKey.arn as string;
    await deleteTenant(leaving);
    const key = (await fakeRecords<any[]>('kms', '/keys')).find((k) => arn.endsWith(k.id));
    expect(key).toMatchObject({ enabled: false });
    expect(key.deletionDate).toBeGreaterThan(Date.now() / 1000);
  });
});

test.describe('ENC-03 Keys are rotated', { tag: ['@security', '@ENC-03'] }, () => {
  test('a new version seals what comes; what was sealed still opens, and is sealed again by maintenance', async () => {
    expectForbidden(await designer.post('/security/encryption/rotate'));
    expectForbidden(await Api.as(inst.members.mlro).get('/security/encryption'));
    const rotated = await inst.bank.adminApi.post('/security/encryption/rotate');
    expectStatus(rotated, 200);
    expect(rotated.body).toMatchObject({ activeVersion: 2, versions: [{ version: 1, status: 'retired' }, { version: 2, status: 'active', createdBy: inst.bank.admin.user.email }], wrappingKey: { state: 'Enabled' } });
    expect(JSON.stringify((await inst.bank.adminApi.get(`/cases/${caseId}`)).body)).toContain(`${CANARY} kept`);
    expectStatus(await systems.post('/decisions/vault/evaluate', { inputs: { Amount: 9, Note: CANARY } }), 200);
    const versions = () => withOwnerDb((owner: postgres.Sql) => owner`select split_part(trim(both '"' from inputs::text), ':', 3) as v, count(*)::int as n from decision_evaluations where tenant_id = ${inst.bank.tenant.id} group by 1 order by 1`);
    expect((await versions()).map((r) => r.v)).toEqual(['1', '2']);
    expect((await inst.bank.adminApi.get('/audit?action=encryption.key_rotated')).body).toHaveLength(1);

    execFileSync('bun', ['./scripts/encryption.ts', 'reseal', inst.bank.key], { cwd: join(ROOT, 'apps/core'), stdio: 'pipe' });
    expect((await versions()).map((r) => r.v)).toEqual(['2']);
    expect((await systems.post('/decisions/vault/evaluate', { inputs: { Amount: 9, Note: CANARY } })).body.results).toEqual({ Route: `${CANARY} route` });
    expect(JSON.stringify((await inst.bank.adminApi.get(`/cases/${caseId}`)).body)).toContain(`${CANARY} kept`);
    // The trail still holds together: what it says did not change, only how it is kept.
    const events = (await inst.bank.adminApi.get(`/cases/${caseId}/timeline`)).body as any[];
    expect(events.length).toBeGreaterThan(5);
    expect((await inst.bank.adminApi.get('/cases?search=quetzal')).body.map((c: any) => c.id)).toContain(caseId);
    expectStatus(await inst.bank.adminApi.get(`/decision-evaluations/cases/${caseId}`), 200);
    expect((await inst.bank.adminApi.post(`/decision-evaluations/cases/${caseId}/replay`)).body).toMatchObject({ identical: true });
  });
});
