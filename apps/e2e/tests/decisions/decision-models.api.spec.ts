import postgres from 'postgres';
import { test, expect } from '../../support/test';
import { Api, expectForbidden, expectStatus } from '../../support/api';
import { addClient, createTenant, deleteTenant } from '../../support/factories';
import { waitForEmail } from '../../support/mailbox';
import { prepareInstitution, waitForCase, type Institution } from '../../support/scenario';
import { decisionsOf, MEMBERS, publishModel, publishModelV1, publishScenarioWorkflow, startCase } from '../../support/decisions';
import { withOwnerDb } from '../../support/infra';

/** DEC-01 … DEC-06: decision models, from the draft to the decisions they take. */
let inst: Institution;
let designer: Api;
let systems: Api;
test.beforeAll(async () => {
  inst = await prepareInstitution({ members: { ...MEMBERS, auditor: 'auditor', agent: 'support_agent' } });
  designer = Api.as(inst.members.designer);
  systems = Api.as(inst.members.systems);
});
test.afterAll(async () => { await deleteTenant(inst?.bank); });

type Rows = string[][];
/** A model of one table over `Amount` and `Kind`. */
const limits = (rows: Rows, extra: Record<string, any> = {}, table: Record<string, any> = {}) => ({
  name: 'Limits', conduct: { use: 'internal' }, inputs: [{ id: 'a', name: 'Amount', type: 'number' }, { id: 'k', name: 'Kind', type: 'string', allowedValues: '"card", "cash"' }],
  decisions: [{
    id: 'd', name: 'Route', requires: { inputs: ['a', 'k'] },
    logic: {
      kind: 'table', hitPolicy: 'U', inputs: [{ id: 'c1', expression: 'Amount' }, { id: 'c2', expression: 'Kind' }], outputs: [{ id: 'o', name: 'Route', type: 'string', allowedValues: '"auto", "manual"' }],
      rules: rows.map((r, i) => ({ id: `r${i}`, when: r.slice(0, 2), then: r.slice(2) })), ...table,
    },
  }], ...extra,
});
const GOOD: Rows = [['<= 100', '-', '"auto"'], ['> 100', '"card"', '"manual"'], ['> 100', '"cash"', '"manual"']];
const create = async (key: string, model: unknown) => { const res = await designer.post('/decisions', { key, model }); expectStatus(res, 201); return res.body; };
const publishErrors = async (key: string, model: unknown) => {
  expectStatus(await designer.put(`/decisions/${key}`, { model }), 200);
  const res = await designer.post(`/decisions/${key}/publish`);
  expectStatus(res, 422);
  return res.body.errors.join('\n') as string;
};

/** A workflow of one decision step, then approve or reject. */
const workflow = (config: Record<string, unknown>, events: Record<string, string>, extra: string[] = []) => JSON.stringify({
  schemaVersion: '1', name: `Decide ${Math.random().toString(36).slice(2, 8)}`, description: 'e2e', version: 1, triggers: [], inputs: [{ id: 'amount', name: 'amount', type: 'number', required: true }, { id: 'kind', name: 'kind', type: 'string' }],
  steps: [
    { id: 'start', name: 'Start', type: 'start', events: [{ name: 'finished', next: ['decide'] }] },
    { id: 'decide', name: 'Decide', type: 'decision', config, events: Object.entries(events).map(([name, next]) => ({ name, next: [next] })) },
    { id: 'yes', name: 'Yes', type: 'case.decision', config: { status: 'approved', notifyApplicant: false }, events: [] },
    { id: 'no', name: 'No', type: 'case.decision', config: { status: 'rejected', notifyApplicant: false }, events: [] },
    ...extra.map((e) => JSON.parse(e)),
  ],
});
const FACTS = { Amount: '= input.amount', Kind: '= input.kind' };
const saveWorkflow = async (yaml: string) => { const res = await designer.post('/workflows', { yaml }); expectStatus(res, 201); return res.body.id as string; };
const validation = async (yaml: string) => (await designer.get(`/workflows/${await saveWorkflow(yaml)}/validation`)).body.errors.join('\n') as string;
const publishWorkflow = async (yaml: string) => { const id = await saveWorkflow(yaml); expectStatus(await designer.post(`/workflows/${id}/publish`), 200); return id; };
const finished = (caseId: string) => waitForCase(inst.bank.adminApi, caseId, (c) => ['approved', 'rejected', 'failed', 'completed'].includes(c.status), 30_000);
const start = (id: string, inputs: Record<string, unknown>) => startCase(Api.as(inst.members.rm), id, inputs);

test.describe('DEC-01 Model decisions', { tag: ['@flow-designer', '@DEC-01'] }, () => {
  test('from a template or from scratch; who may read, edit, publish, decide', async () => {
    const templates = await designer.get('/decisions/templates');
    expect(templates.body.map((t: any) => t.id)).toEqual(['loan-underwriting', 'customer-risk', 'card-dispute']);
    const blank = await designer.post('/decisions', { name: 'Fee waiver' });
    expectStatus(blank, 201);
    expect(blank.body).toMatchObject({ key: 'fee-waiver', activeVersion: null, check: { publishable: false, problems: [{ code: 'use', message: expect.stringContaining('what this decision is used for') }] } });
    blank.body.model.conduct = { use: 'internal' };
    expectStatus(await designer.put('/decisions/fee-waiver', { model: blank.body.model }), 200);
    expectStatus(await designer.post('/decisions', { key: 'fee-waiver', name: 'x' }), 409);
    expectStatus(await designer.post('/decisions', { key: 'Not a key' }), 400);
    expectStatus(await designer.put('/decisions/fee-waiver', { model: { decisions: 'nope' } }), 422);
    expectStatus(await designer.get('/decisions/nothing'), 404);

    expectStatus(await Api.as(inst.members.auditor).get('/decisions/fee-waiver'), 200);
    expectForbidden(await Api.as(inst.members.auditor).put('/decisions/fee-waiver', { model: blank.body.model }));
    expectForbidden(await Api.as(inst.members.systems).post('/decisions/fee-waiver/publish'));
    expectForbidden(await Api.as(inst.members.designer).post('/decisions/fee-waiver/evaluate', { inputs: { Amount: 1 } }));
    for (const who of ['analyst', 'rm', 'agent'] as const) expectForbidden(await Api.as(inst.members[who]).get('/decisions'));
    // Compliance approves what it does not edit nor submit.
    expectForbidden(await Api.as(inst.members.mlro).put('/decisions/fee-waiver', { model: blank.body.model }));
    expectForbidden(await Api.as(inst.members.mlro).post('/decisions/fee-waiver/publish'));
    expectForbidden(await designer.post('/decisions/fee-waiver/review/approve'));
    await publishModel(inst, 'fee-waiver', 1);
    // A published model is part of the record.
    expectStatus(await designer.delete('/decisions/fee-waiver'), 409);
    const scratch = await designer.post('/decisions', { name: 'Scratch' });
    expectStatus(await designer.delete(`/decisions/${scratch.body.key}`), 204);
  });

  test('another institution sees none of it', async () => {
    const other = await createTenant();
    try {
      expect((await other.adminApi.get('/decisions')).body).toEqual([]);
      expectStatus(await other.adminApi.get('/decisions/fee-waiver'), 404);
      expectStatus(await other.adminApi.post('/decisions/fee-waiver/evaluate', { inputs: { Amount: 1 } }), 404);
    } finally { await deleteTenant(other); }
  });
});

test.describe('DEC-02 Publishing checks the model', { tag: ['@flow-designer', '@DEC-02'] }, () => {
  test('gaps, overlaps, mistakes, clocks and failing examples are refused, with the reason', async () => {
    await create('limits', limits(GOOD));
    expect(await publishErrors('limits', limits(GOOD.slice(0, 2)))).toContain('no rule applies when Amount > 100 and Kind "cash"');
    expect(await publishErrors('limits', limits([...GOOD, ['[90..110]', '"cash"', '"auto"']]))).toMatch(/rules 1 and 4 both apply when Amount \[90\.\.100\] and Kind "cash"/);
    expect(await publishErrors('limits', limits([['<= ', '-', '"auto"'], ...GOOD.slice(1)]))).toContain('An expression is missing');
    expect(await publishErrors('limits', limits([['<= Limit', '-', '"auto"'], ...GOOD.slice(1)]))).toContain('"Limit" is not known here');
    expect(await publishErrors('limits', limits([['<= 100', '-', '"nope"'], ...GOOD.slice(1)]))).toContain('"nope" is not one of the values');
    expect(await publishErrors('limits', limits([['"a"', '-', '"auto"'], ...GOOD.slice(1)]))).toContain('the column holds a number');
    expect(await publishErrors('limits', { ...limits(GOOD), decisions: [...limits(GOOD).decisions, { id: 'e', name: 'When', logic: { kind: 'literal', text: 'today()' } }] })).toContain('depends on the clock');
    expect(await publishErrors('limits', limits(GOOD, { tests: [{ id: 't', name: 'Small cash', inputs: { Amount: 50, Kind: 'cash' }, expected: { Route: 'manual' } }] }))).toContain('Test "Small cash" fails: Route is "auto", expected "manual"');
    // A gap the institution accepts is recorded with its reason; a default output closes it.
    expectStatus(await designer.put('/decisions/limits', { model: limits(GOOD.slice(0, 2), {}, { acceptGaps: { reason: 'Cash above 100 is refused before this decision' } }) }), 200);
    await publishModel(inst, 'limits', 1);
    const audit = await inst.bank.adminApi.get('/audit?action=decision_model.published');
    expect(audit.body.find((e: any) => e.details.key === 'limits').details).toMatchObject({ version: 1, note: 'version 1', submittedBy: inst.members.designer.email, approvedBy: inst.members.mlro.email, acceptedGaps: [{ table: 'Route', reason: 'Cash above 100 is refused before this decision' }] });
    expectStatus(await designer.post('/decisions/limits/publish'), 409);
  });

  test('the check says where: rules, columns, a combination no rule covers', async () => {
    const check = await designer.post('/decisions/check', { model: limits(GOOD.slice(0, 2)) });
    expectStatus(check, 200);
    expect(check.body.publishable).toBe(false);
    expect(check.body.tables[0].gaps[0]).toMatchObject({ when: ['> 100', '"cash"'], possible: false, witness: [{ label: 'Amount' }, { label: 'Kind', value: 'cash' }] });
  });
});

test.describe('DEC-03 Versions never change', { tag: ['@flow-designer', '@DEC-03'] }, () => {
  test('the application cannot alter a version nor the log; an altered one decides nothing', async () => {
    await create('frozen', limits(GOOD));
    await publishModel(inst, 'frozen', 1);
    expectStatus(await systems.post('/decisions/frozen/evaluate', { inputs: { Amount: 5, Kind: 'card' } }), 200);
    // As the role the API connects with.
    const sql = postgres('postgres://lintelia_app:lintelia_app_local@localhost:5433/lintelia', { max: 1, onnotice: () => undefined });
    const attempt = (run: (tx: postgres.TransactionSql) => Promise<unknown>) => sql.begin(async (tx) => { await tx`select set_config('app.tenant_id', ${inst.bank.tenant.id}, true)`; await run(tx); }).then(() => 'done', (e) => e.message as string);
    try {
      for (const run of [
        (tx: any) => tx`update decision_versions set model = '{}'`, (tx: any) => tx`update decision_versions set checksum = 'x'`, (tx: any) => tx`delete from decision_versions`,
        (tx: any) => tx`update decision_evaluations set results = '{}'`, (tx: any) => tx`delete from decision_evaluations`,
      ]) expect(await attempt(run)).toMatch(/permission denied/);
    } finally { await sql.end(); }
    // Someone with the owner's access does it anyway: the checksum says so, and nothing is decided with it.
    const version = (owner: postgres.Sql) => owner`select v.id, v.model #>> '{}' as sealed from decision_versions v join decision_models m on m.id = v.model_id where m.key = 'frozen' and m.tenant_id = ${inst.bank.tenant.id}`;
    const put = (owner: postgres.Sql, id: string, value: unknown) => owner`update decision_versions set model = ${owner.json(value as never)} where id = ${id}`;
    await withOwnerDb(async (owner: postgres.Sql) => {
      const [{ id, sealed }] = await version(owner);
      const decided = () => systems.post('/decisions/frozen/evaluate', { inputs: { Amount: 5, Kind: 'card' } });
      // Another model in its place, not sealed; one byte changed; what was sealed for another column.
      await put(owner, id, limits(GOOD.map((r) => [r[0], r[1], '"manual"'])));
      expect((await decided()).body.error).toContain('is not sealed');
      await put(owner, id, `${sealed.slice(0, -6)}${sealed.at(-6) === 'A' ? 'B' : 'A'}${sealed.slice(-5)}`);
      expect((await decided()).body.error).toContain('does not open');
      const [{ draft }] = await owner`select draft #>> '{}' as draft from decision_models where key = 'frozen' and tenant_id = ${inst.bank.tenant.id}`;
      await put(owner, id, draft);
      expect((await decided()).body.error).toContain('sealed for decision_models.draft was found in decision_versions.model');
      // Another version of the same model, sealed for the same column: its checksum is not the one of this version.
      const other = await owner`select v.model #>> '{}' as sealed from decision_versions v where v.tenant_id = ${inst.bank.tenant.id} and v.id <> ${id} limit 1`;
      await put(owner, id, other[0].sealed);
      expect((await decided()).body.error).toContain('does not match its checksum');
      await put(owner, id, sealed);
      expectStatus(await decided(), 200);
    });
  });

  test('restore a version into the draft, retire a model nobody uses', async () => {
    await create('history', limits(GOOD));
    await publishModel(inst, 'history', 1);
    const v2 = limits(GOOD.map((r) => r.map((c) => c.replace('100', '200'))));
    expectStatus(await designer.put('/decisions/history', { model: v2 }), 200);
    await publishModel(inst, 'history', 2);
    const restored = await designer.post('/decisions/history/versions/1/restore');
    expectStatus(restored, 200);
    expect(restored.body.model.decisions[0].logic.rules[0].when[0]).toBe('<= 100');
    expect(restored.body).toMatchObject({ activeVersion: 2, changed: true });
    expect((await designer.post('/decisions/history/retire')).body).toMatchObject({ retiredVersion: 2 });
    expectStatus(await systems.post('/decisions/history/evaluate', { inputs: { Amount: 5, Kind: 'card' } }), 409);
    // A named version still answers.
    expect((await systems.post('/decisions/history/evaluate', { inputs: { Amount: 150, Kind: 'card' }, version: 2 })).body.results).toEqual({ Route: 'auto' });
  });
});

test.describe('DEC-04 Decisions as a service', { tag: ['@integrations', '@DEC-04'] }, () => {
  test("the institution's systems decide; everything is recorded and can be taken again", async () => {
    await create('service', limits(GOOD));
    await publishModel(inst, 'service', 1);
    const res = await systems.post('/decisions/service/evaluate', { inputs: { Amount: 101.5, Kind: 'cash', Extra: 'ignored' } });
    expectStatus(res, 200);
    expect(res.body).toMatchObject({ results: { Route: 'manual' }, model: { key: 'service', version: 1 }, error: null, source: 'api' });
    expect(res.body.trace[0].tables[0]).toMatchObject({ hitPolicy: 'U', inputs: [{ label: 'Amount', value: 101.5 }, { label: 'Kind', value: 'cash' }], matched: [{ rule: 3 }] });
    expect((await systems.post(`/decision-evaluations/${res.body.id}/replay`)).body).toMatchObject({ identical: true });
    // A decision that cannot be taken is an answer too, and the same one every time.
    const errors = [];
    for (let i = 0; i < 3; i++) errors.push((await systems.post('/decisions/service/evaluate', { inputs: { Amount: '101', Kind: 'cash' } })).body);
    expect(errors.map((e) => e.error.code)).toEqual(['invalid_input', 'invalid_input', 'invalid_input']);
    expect(new Set(errors.map((e) => e.resultHash)).size).toBe(1);
    expect((await systems.post('/decisions/service/evaluate', { inputs: { Kind: 'cash' } })).body.error).toMatchObject({ code: 'missing_input', message: 'The input "Amount" is missing' });
    expect((await systems.post('/decisions/service/evaluate', { inputs: { Amount: 1, Kind: 'gold' } })).body.error.message).toContain('does not allow "gold"');
    expectStatus(await systems.post('/decisions/service/evaluate', { inputs: [] }), 400);
  });
});

test.describe('DEC-05 Decisions in workflows', { tag: ['@flow-designer', '@DEC-05'] }, () => {
  test.describe.configure({ mode: 'serial' });
  test.beforeAll(async () => { await create('routing', limits(GOOD)); });

  test('a workflow is published only with a decision it can take and a branch for everything it can answer', async () => {
    expect(await validation(workflow({ model: 'routing', inputs: FACTS }, { done: 'yes' }))).toContain('"Limits" is not published');
    await publishModel(inst, 'routing', 1);
    expect(await validation(workflow({ model: 'routing', inputs: FACTS }, { done: 'yes' }))).toBe('');
    expect(await validation(workflow({ model: 'nope', inputs: FACTS }, { done: 'yes' }))).toContain('there is no decision model "nope"');
    expect(await validation(workflow({ model: 'routing', inputs: { Amount: '= input.amount' } }, { done: 'yes' }))).toContain('the input "Kind" is not given');
    expect(await validation(workflow({ model: 'routing', inputs: { ...FACTS, Foo: '1' } }, { done: 'yes' }))).toContain('the model has no input "Foo"');
    expect(await validation(workflow({ model: 'routing', inputs: { ...FACTS, Kind: 'gold' } }, { done: 'yes' }))).toContain('does not allow "gold"');
    expect(await validation(workflow({ model: 'routing', decisions: ['Rute'], inputs: FACTS }, { done: 'yes' }))).toContain('no decision "Rute"');
    expect(await validation(workflow({ model: 'routing', inputs: FACTS, branchOn: 'Route', outcomes: [{ key: 'auto' }] }, { auto: 'yes' }))).toContain('nothing happens when Route is "manual"');
    expect(await validation(workflow({ model: 'routing', inputs: FACTS, branchOn: 'Route', outcomes: [{ key: 'auto' }, { key: 'maybe' }] }, { auto: 'yes', no_match: 'no', maybe: 'no' }))).toContain('the outcome "maybe" never happens');
    expect(await validation(workflow({ model: 'routing', inputs: FACTS, branchOn: 'Route', outcomes: [{ key: 'auto' }] }, { auto: 'yes', no_match: 'no' }))).toBe('');
    expect(await validation(workflow({ model: 'routing', inputs: FACTS, version: 9 }, { done: 'yes' }))).toContain('has no version 9');
    expect(await validation(workflow({ model: 'routing', inputs: FACTS, version: 'latest' }, { done: 'yes' }))).toContain('version is "case", "publish" or a number');
  });

  test('branches by the result; a decision that cannot be taken takes "failed", or stops the case where people see why', async () => {
    const branching = await publishWorkflow(workflow({ model: 'routing', inputs: FACTS, branchOn: 'Route', outcomes: [{ key: 'auto' }, { key: 'manual' }] }, { auto: 'yes', manual: 'no' }));
    expect((await finished(await start(branching, { amount: 10, kind: 'cash' }))).status).toBe('approved');
    expect((await finished(await start(branching, { amount: 1000, kind: 'cash' }))).status).toBe('rejected');
    const stopped = await start(branching, { amount: 'ten', kind: 'cash' });
    expect((await finished(stopped)).status).toBe('failed');
    const timeline = await inst.bank.adminApi.get(`/cases/${stopped}/timeline`);
    expect(timeline.body.find((e: any) => e.action === 'case.failed').details.error).toContain('The input "Amount" expects a number, got "ten"');
    // The failed attempt is in the log as well.
    expect((await decisionsOf(inst.bank.adminApi, stopped)).decisions[0].error.code).toBe('invalid_input');

    const handled = await publishWorkflow(workflow({ model: 'routing', inputs: FACTS }, { done: 'yes', failed: 'no' }));
    expect((await finished(await start(handled, { amount: 'ten', kind: 'cash' }))).status).toBe('rejected');
  });

  test('a new version that would break the workflows using it is refused; a model in use cannot be retired', async () => {
    const more = limits(GOOD);
    (more.inputs as any[]).push({ id: 'n', name: 'Country', type: 'string' });
    (more.decisions[0].requires.inputs as string[]).push('n');
    (more.decisions[0].logic.inputs as any[]).push({ id: 'c3', expression: 'Country' });
    more.decisions[0].logic.rules.forEach((r: any) => r.when.push('-'));
    expect(await publishErrors('routing', more)).toMatch(/Workflow "Decide \w+", step "Decide": the input "Country" is not given/);
    expectStatus(await designer.post('/decisions/routing/retire'), 409);
    expectStatus(await designer.post('/decisions/routing/versions/1/restore'), 200);
  });

  test('bound to the case, to the publication of the workflow, or to a version; sub-workflows follow their parent', async () => {
    const atStart = await publishWorkflow(workflow({ model: 'routing', inputs: FACTS, branchOn: 'Route', outcomes: [{ key: 'auto' }, { key: 'manual' }] }, { auto: 'yes', manual: 'no' }));
    const atPublish = await publishWorkflow(workflow({ model: 'routing', version: 'publish', inputs: FACTS, branchOn: 'Route', outcomes: [{ key: 'auto' }, { key: 'manual' }] }, { auto: 'yes', manual: 'no' }));
    const fixed = await publishWorkflow(workflow({ model: 'routing', version: 1, inputs: FACTS, branchOn: 'Route', outcomes: [{ key: 'auto' }, { key: 'manual' }] }, { auto: 'yes', manual: 'no' }));
    // A parent that waits, then calls `atStart` as a sub-workflow.
    const parent = JSON.stringify({
      schemaVersion: '1', name: 'Parent', description: 'e2e', version: 1, triggers: [], inputs: [],
      steps: [
        { id: 'start', name: 'Start', type: 'start', events: [{ name: 'finished', next: ['first'] }] },
        { id: 'first', name: 'First', type: 'decision', config: { model: 'routing', inputs: FACTS }, events: [{ name: 'done', next: ['hold'] }] },
        { id: 'hold', name: 'Hold', type: 'webhook.wait', config: { name: 'go', timeout: 'PT5M' }, events: [{ name: 'received', next: ['child'] }, { name: 'timeout', next: [] }] },
        { id: 'child', name: 'Child', type: 'workflow.call', config: { workflowId: atStart, inputs: { amount: '= input.amount', kind: '= input.kind' } }, events: [{ name: 'completed', next: ['yes'] }, { name: 'failed', next: [] }] },
        { id: 'yes', name: 'Yes', type: 'case.decision', config: { status: 'approved', notifyApplicant: false }, events: [] },
      ],
    });
    const parentId = await saveWorkflow(parent);
    const published = await designer.post(`/workflows/${parentId}/publish`);
    expectStatus(published, 200);
    const parentCase = await start(parentId, { amount: 150, kind: 'card' });
    await waitForCase(inst.bank.adminApi, parentCase, (c) => !!c.calculations.length, 20_000);

    // Version 2: everything up to 200 is automatic.
    expectStatus(await designer.put('/decisions/routing', { model: limits(GOOD.map((r) => r.map((c) => c.replace('100', '200')))) }), 200);
    await publishModel(inst, 'routing', 2);
    expect((await finished(await start(atStart, { amount: 150, kind: 'card' }))).status).toBe('approved');
    expect((await finished(await start(atPublish, { amount: 150, kind: 'card' }))).status).toBe('rejected');
    expect((await finished(await start(fixed, { amount: 150, kind: 'card' }))).status).toBe('rejected');

    expectStatus(await Api.as(inst.members.systems).post(`/cases/${parentCase}/signals/go`, {}), 202);
    await finished(parentCase);
    const children = await inst.bank.adminApi.get(`/cases?workflowId=${atStart}`);
    const child = children.body.find((c: any) => c.source === 'child:child');
    expect(child.status).toBe('rejected');
    expect((await decisionsOf(inst.bank.adminApi, child.id)).pins.routing).toMatchObject({ version: 1, via: 'parent' });
  });

  test('who may see a case sees what it decided, and nobody else; the evidence pack holds it', async () => {
    const id = await publishWorkflow(workflow({ model: 'routing', inputs: FACTS }, { done: 'yes' }));
    const caseId = await start(id, { amount: 5, kind: 'cash' });
    await finished(caseId);
    expectStatus(await Api.as(inst.members.analyst).get(`/decision-evaluations/cases/${caseId}`), 404);
    const evidence = await inst.bank.adminApi.get(`/cases/${caseId}/export`);
    expect(evidence.body.automatedDecisions[0]).toMatchObject({ model: { key: 'routing', version: 2 }, inputs: { Amount: 5, Kind: 'cash' }, results: { Route: 'auto' } });
  });
});

test.describe('DEC-06 DMN files', { tag: ['@flow-designer', '@DEC-06'] }, () => {
  test('a version goes out as DMN and comes back as a model that decides the same', async () => {
    await create('files', limits(GOOD, { tests: [{ id: 't', name: 'one', inputs: { Amount: 5, Kind: 'cash' }, expected: { Route: 'auto' } }] }));
    await publishModel(inst, 'files', 1);
    const xml = await designer.get('/decisions/files/dmn?version=1');
    expectStatus(xml, 200);
    expect(xml.headers.get('content-type')).toContain('xml');
    expect(xml.body).toContain('hitPolicy="UNIQUE"');
    const imported = await designer.post('/decisions/import', { xml: xml.body });
    expectStatus(imported, 201);
    expect(imported.body).toMatchObject({ warnings: [], check: { publishable: true } });
    await publishModel(inst, imported.body.key, 1);
    for (const Amount of [0, 100, 100.01, 5000]) for (const Kind of ['card', 'cash']) {
      const [a, b] = await Promise.all(['files', imported.body.key].map((k) => systems.post(`/decisions/${k}/evaluate`, { inputs: { Amount, Kind } })));
      expect(b.body.results).toEqual(a.body.results);
    }
    const bad = await designer.post('/decisions/import', { xml: '<!DOCTYPE x [<!ENTITY a "b">]><definitions/>' });
    expectStatus(bad, 422);
  });
});

test.describe('DEC-09 Two people publish a decision', { tag: ['@flow-designer', '@compliance', '@DEC-09'] }, () => {
  const mlro = () => Api.as(inst.members.mlro);
  const admin = () => inst.bank.adminApi;
  const stricter = (n: number) => limits(GOOD.map((r) => r.map((c) => c.replace('100', String(n)))));

  test('submitted by one, approved by another, who reads what changed and what it would have changed', async () => {
    await create('two', limits(GOOD));
    await publishModel(inst, 'two', 1);
    for (const Amount of [50, 150, 250]) expectStatus(await systems.post('/decisions/two/evaluate', { inputs: { Amount, Kind: 'card' } }), 200);
    expectStatus(await designer.put('/decisions/two', { model: stricter(200) }), 200);
    const submitted = await designer.post('/decisions/two/publish', { note: 'Automatic up to 200' });
    expectStatus(submitted, 202);
    expect(submitted.body).toMatchObject({ status: 'pending_approval', review: { baseVersion: 1, submittedBy: inst.members.designer.email, canApprove: false, canWithdraw: true, obstacle: expect.any(String) } });
    // Nothing decides by it yet.
    expect((await systems.post('/decisions/two/evaluate', { inputs: { Amount: 150, Kind: 'card' } })).body).toMatchObject({ results: { Route: 'manual' }, model: { version: 1 } });
    expectStatus(await designer.post('/decisions/two/publish'), 409);
    expect((await designer.get('/decisions')).body.find((m: any) => m.key === 'two').review).toMatchObject({ submittedBy: inst.members.designer.email });

    const review = await mlro().get('/decisions/two/review');
    expectStatus(review, 200);
    expect(review.body.review).toMatchObject({ canApprove: true, note: 'Automatic up to 200' });
    expect(review.body.changes).toContainEqual(expect.objectContaining({ kind: 'changed', element: 'Decision "Route"', where: 'rule 1', before: '<= 100 | - → "auto"', after: '<= 200 | - → "auto"' }));
    // 150 was decided twice, and would have come out differently both times.
    expect(review.body.impact).toEqual({ sample: 4, different: 2, failing: 0, byDecision: { Route: 2 } });

    // The draft goes on; what was submitted is what is approved.
    expectStatus(await designer.put('/decisions/two', { model: stricter(999) }), 200);
    expectStatus(await mlro().post('/decisions/two/review/approve', { checksum: 'not what I read' }), 409);
    const approved = await mlro().post('/decisions/two/review/approve', { checksum: review.body.review.checksum, reason: 'Within appetite' });
    expectStatus(approved, 200);
    expect(approved.body).toMatchObject({ version: 2, submittedBy: inst.members.designer.email, approvedBy: inst.members.mlro.email });
    expect((await systems.post('/decisions/two/evaluate', { inputs: { Amount: 250, Kind: 'card' } })).body).toMatchObject({ results: { Route: 'manual' }, model: { version: 2 } });
    const got = (await designer.get('/decisions/two')).body;
    expect(got).toMatchObject({ review: null, activeVersion: 2, changed: true, versions: [{ version: 2, publishedBy: inst.members.designer.email, approvedBy: inst.members.mlro.email }, {}] });
    expectStatus(await mlro().post('/decisions/two/review/approve'), 409);
  });

  test('nobody approves their own work: not who submitted it, not who edited it', async () => {
    await create('own', limits(GOOD));
    // The administrator holds every permission, and edited it too.
    expectStatus(await admin().put('/decisions/own', { model: stricter(300) }), 200);
    expectStatus(await designer.post('/decisions/own/publish'), 202);
    const own = await admin().post('/decisions/own/review/approve');
    expectStatus(own, 403);
    expect(own.body.error).toContain('You edited it');
    expectStatus(await designer.post('/decisions/own/review/withdraw'), 200);
    // Submitting it oneself does not help either.
    expectStatus(await admin().post('/decisions/own/publish'), 202);
    expect((await admin().post('/decisions/own/review/approve')).body.error).toContain('You submitted it');
    expectStatus(await mlro().post('/decisions/own/review/reject', { reason: '' }), 400);
    const rejected = await mlro().post('/decisions/own/review/reject', { reason: 'No impact assessment' });
    expectStatus(rejected, 200);
    expect(rejected.body).toMatchObject({ status: 'rejected', decisionReason: 'No impact assessment' });
    expect((await designer.get('/decisions/own')).body).toMatchObject({ activeVersion: null, review: null });
    expect((await designer.get('/decisions/own/reviews')).body.map((r: any) => r.status)).toEqual(['rejected', 'withdrawn']);
    // An API client holds no approval, whatever its permissions.
    const trail = (await inst.bank.adminApi.get('/audit')).body.filter((e: any) => e.details?.key === 'own').map((e: any) => e.action);
    for (const action of ['decision_model.submitted', 'decision_model.withdrawn', 'decision_model.rejected']) expect(trail).toContain(action);
  });

  test('the database holds the same rule: no version without an approval, no approval of one\'s own', async () => {
    await create('db', limits(GOOD));
    expectStatus(await designer.post('/decisions/db/publish'), 202);
    const sql = postgres('postgres://lintelia_app:lintelia_app_local@localhost:5433/lintelia', { max: 1, onnotice: () => undefined });
    const attempt = (run: (tx: postgres.TransactionSql) => Promise<unknown>) => sql.begin(async (tx) => { await tx`select set_config('app.tenant_id', ${inst.bank.tenant.id}, true)`; await run(tx); }).then(() => 'done', (e) => e.message as string);
    try {
      const insert = (tx: any) => tx`insert into decision_versions (model_id, version, model, checksum, engine_version, published_by, approved_by, review_id)
        select r.model_id, 1, r.model, r.checksum, '1', r.submitted_by, 'someone@else', r.id from decision_reviews r join decision_models m on m.id = r.model_id where m.key = 'db'`;
      expect(await attempt(insert)).toContain('needs the approval of a second person');
      expect(await attempt((tx) => tx`update decision_reviews set status = 'approved', decided_by = submitted_by where status = 'pending'`)).toContain('decision_reviews_second_person');
      expect(await attempt((tx) => tx`update decision_reviews set status = 'approved' where status = 'pending'`)).toContain('decision_reviews_second_person');
      expect(await attempt((tx) => tx`update decision_reviews set model = '{}'`)).toContain('permission denied');
      expect(await attempt((tx) => tx`update decision_reviews set status = 'pending' where status = 'rejected'`)).toContain('was decided');
    } finally { await sql.end(); }
  });

  test('without a second person, nothing is published', async () => {
    const solo = await createTenant();
    try {
      expectStatus(await solo.adminApi.post('/decisions', { key: 'solo', model: limits(GOOD) }), 201);
      const res = await solo.adminApi.post('/decisions/solo/publish');
      expectStatus(res, 409);
      expect(res.body.error).toContain('Nobody else can approve it');
    } finally { await deleteTenant(solo); }
  });
});

test.describe('DEC-10 What the law lets decide', { tag: ['@flow-designer', '@compliance', '@DEC-10'] }, () => {
  const credit = (change: (m: any) => void = () => undefined) => {
    const m: any = {
      ...limits([['<= 100', '-', '"auto"'], ['> 100', '-', '"manual"']]), conduct: { use: 'credit', adverse: { decision: 'Route', values: ['manual'], reasons: 'Why' } },
      tests: [{ id: 't', name: 'refused', inputs: { Amount: 500, Kind: 'cash' }, expected: { Route: 'manual' } }],
    };
    m.decisions.push({ id: 'w', name: 'Why', type: 'list<string>', requires: { inputs: ['a'] }, logic: { kind: 'literal', text: 'if Amount > 400 then ["obligations_excessive"] else []' } });
    change(m);
    return m;
  };

  test('prohibited bases are refused; a permitted use is written down, and the approver reads it', async () => {
    await create('credit', credit());
    expect(await publishErrors('credit', credit((m) => m.inputs.push({ id: 'r', name: 'Religion', type: 'string', justification: 'Because we have always asked for it' })))).toContain('Fla. Stat. 655.0323');
    expect(await publishErrors('credit', credit((m) => m.inputs.push({ id: 'x', name: 'Marital Status', type: 'string' })))).toContain('12 CFR 1002.4');
    expect(await publishErrors('credit', credit((m) => { delete m.conduct.adverse; }))).toContain('adverse action');
    expect(await publishErrors('credit', credit((m) => { m.tests = []; }))).toContain('Add an example that ends in adverse action');
    const permitted = credit((m) => m.inputs.push({ id: 'b', name: 'Date of Birth', type: 'date', optional: true, justification: 'Only to establish the capacity to contract at 18' }));
    expectStatus(await designer.put('/decisions/credit', { model: permitted }), 200);
    expectStatus(await designer.post('/decisions/credit/publish'), 202);
    const review = await Api.as(inst.members.mlro).get('/decisions/credit/review');
    expect(review.body.review.report).toMatchObject({ use: 'credit', permittedUses: [expect.stringContaining('Only to establish the capacity to contract at 18')] });
    expectStatus(await Api.as(inst.members.mlro).post('/decisions/credit/review/approve'), 200);
  });

  test('adverse action without a principal reason is not a decision', async () => {
    const told = await systems.post('/decisions/credit/evaluate', { inputs: { Amount: 500, Kind: 'cash' } });
    expect(told.body).toMatchObject({ error: null, results: { Route: 'manual', Why: ['obligations_excessive'] } });
    const untold = await systems.post('/decisions/credit/evaluate', { inputs: { Amount: 200, Kind: 'cash' }, decisions: ['Route'] });
    expect(untold.body).toMatchObject({ results: null, error: { code: 'adverse_without_reasons' } });
  });

  test('a declined applicant is told why, once, by a notice in their portal; the e-mail says nothing', async () => {
    await publishModelV1(inst, 'loan-underwriting');
    const workflowId = await publishScenarioWorkflow(designer, 'loan-decision');
    const client = await addClient(inst.bank);
    const started = await Api.as(inst.members.rm).post(`/workflows/${workflowId}/executions`, {
      inputs: { fullName: 'Ada Declined', email: client.email, amount: 5000, termMonths: 24, annualIncome: 45000, monthlyObligations: 100, creditScore: 540, scoreFactors: ['delinquent_obligations', 'too_many_inquiries'], incomeSource: 'employed', dateOfBirth: '1990-01-01', applicationDate: new Date().toISOString().slice(0, 10) },
    });
    expectStatus(started, 202);
    const kase = await waitForCase(inst.bank.adminApi, started.body.caseId, (c) => c.status === 'rejected', 30_000);
    expect(kase.notices).toHaveLength(1);
    const notice = kase.notices[0];
    expect(notice).toMatchObject({ kind: 'adverse_action', delivery: 'email', details: { reasons: [{ code: 'delinquent_obligations' }, { code: 'too_many_inquiries' }], report: { score: 540 } } });
    for (const text of ['Delinquent past or present credit obligations with others', 'Number of recent inquiries on credit bureau report', 'Equal Credit Opportunity Act', 'Your credit score: 540', 'free copy of your report', inst.bank.tenant.name]) expect(notice.body).toContain(text);
    expect(notice.body).not.toMatch(/credit_history|below our minimum/);
    expect(new Date(notice.dueAt).getTime() - Date.now()).toBeGreaterThan(28 * 86_400_000);
    // What the client sees.
    const mine = await Api.as(client).get(`/me/cases/${started.body.caseId}`);
    expectStatus(mine, 200);
    expect(mine.body.notices).toEqual([{ id: notice.id, title: notice.title, body: notice.body, issuedAt: notice.issuedAt }]);
    const mail = await waitForEmail({ to: client.email, subject: /A notice about your application/ });
    expect(mail.text).not.toMatch(/denied|unable|score|reason/i);
    expect((await inst.bank.adminApi.get('/audit?action=notice.issued')).body.find((e: any) => e.caseId === started.body.caseId).details).toMatchObject({ kind: 'adverse_action', late: false, reasons: 2 });
    // Given is given.
    const sql = postgres('postgres://lintelia_app:lintelia_app_local@localhost:5433/lintelia', { max: 1, onnotice: () => undefined });
    try {
      const edit = await sql.begin(async (tx) => { await tx`select set_config('app.tenant_id', ${inst.bank.tenant.id}, true)`; await tx`update case_notices set title = 'x'`; }).then(() => 'done', (e) => e.message as string);
      expect(edit).toContain('permission denied');
    } finally { await sql.end(); }
  });
});
