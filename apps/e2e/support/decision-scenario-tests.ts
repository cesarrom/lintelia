import { test, expect } from './test';
import { Api, expectStatus } from './api';
import { deleteTenant } from './factories';
import { prepareInstitution, waitForCase, type Institution } from './scenario';
import {
  approveReview, decisionsOf, MEMBERS, openTask, pick, publishChange, publishModelV1, publishScenarioWorkflow, startCase, stepResult,
  type DecisionScenario,
} from './decisions';

/**
 * SCN-13 … SCN-15 (one spec file each): decision models in running workflows. For each scenario: 30 vectors with expected results (worked out
 * by an independent program), the same results however often a decision is taken, the cases they decide, and cases that
 * keep their rules while three versions are published.
 */
export function decisionScenarioTests(scenario: DecisionScenario) {
  test.describe(`${scenario.id} ${scenario.workflow}`, { tag: ['@scenario', `@${scenario.id}`, '@DEC-04', '@DEC-05'] }, () => {
    test.describe.configure({ mode: 'serial' });
    let inst: Institution;
    let workflowId: string;
    let designer: Api;
    let systems: Api;
    let rm: Api;

    test.beforeAll(async () => {
      inst = await prepareInstitution({ members: MEMBERS });
      designer = Api.as(inst.members.designer);
      systems = Api.as(inst.members.systems);
      rm = Api.as(inst.members.rm);
      await publishModelV1(inst, scenario.model);
      workflowId = await publishScenarioWorkflow(designer, scenario.workflow);
    });
    test.afterAll(async () => { await deleteTenant(inst?.bank); });

    test('the 30 vectors give the expected results', async () => {
      expect(scenario.vectors).toHaveLength(30);
      for (const v of scenario.vectors) {
        const res = await systems.post(`/decisions/${scenario.model}/evaluate`, { inputs: v.inputs, decisions: Object.keys(v.expected.v1) });
        expectStatus(res, 200);
        expect({ vector: v.name, results: res.body.results, version: res.body.model.version }).toEqual({ vector: v.name, results: v.expected.v1, version: 1 });
      }
    });

    test('the same inputs give the same result, 750 times: one after the other, at the same time, keys in any order', async () => {
      test.setTimeout(300_000);
      const seen = new Map<string, Set<string>>();
      const take = async (v: (typeof scenario.vectors)[number], shuffled: boolean) => {
        const inputs = shuffled ? Object.fromEntries(Object.entries(v.inputs).reverse()) : v.inputs;
        const res = await systems.post(`/decisions/${scenario.model}/evaluate`, { inputs, decisions: Object.keys(v.expected.v1) });
        expectStatus(res, 200);
        const { inputHash, resultHash, results, trace, checksum } = res.body;
        seen.set(v.name, (seen.get(v.name) ?? new Set()).add(JSON.stringify({ inputHash, resultHash, results, trace, checksum })));
      };
      for (let round = 0; round < 5; round++) for (const v of scenario.vectors) await take(v, round % 2 === 1);
      for (let round = 0; round < 20; round++) await Promise.all(scenario.vectors.map((v) => take(v, round % 2 === 1)));
      expect([...seen.values()].map((s) => s.size)).toEqual(Array(30).fill(1));
    });

    test('30 cases: each decides as expected, takes the branch the result says and writes down what it decided on', async () => {
      test.setTimeout(180_000);
      const started = await Promise.all(scenario.vectors.map(async (v) => ({ v, caseId: await startCase(rm, workflowId, scenario.caseInputs(v.inputs, v.name)) })));
      for (const { v, caseId } of started) {
        const expected = scenario.outcome(v.expected.v1);
        const kase = await waitForCase(inst.bank.adminApi, caseId, (c) => (expected === 'review' ? c.tasks.length > 0 : ['approved', 'rejected', 'failed'].includes(c.status)), 60_000);
        const values = stepResult(kase, scenario.step);
        expect({ vector: v.name, ...values }).toEqual({ vector: v.name, ...pick(v.expected.v1, Object.keys(values ?? {})) });
        expect(Object.keys(values ?? {}).length).toBeGreaterThan(3);
        expect({ vector: v.name, status: kase.status }).toEqual({ vector: v.name, status: expected === 'review' ? 'in_review' : expected });
        const { decisions, pins } = await decisionsOf(inst.bank.adminApi, caseId);
        expect(pins[scenario.model]).toMatchObject({ version: 1, via: 'start' });
        expect(decisions).toHaveLength(1);
        expect(decisions[0].trace.length).toBeGreaterThan(2);
        // Every decision says which rules of which table applied.
        expect(decisions[0].trace.flatMap((t: any) => t.tables).every((t: any) => Array.isArray(t.matched))).toBe(true);
      }
      // Taken again, every decision is identical.
      for (const { caseId } of started) {
        const replay = await inst.bank.adminApi.post(`/decision-evaluations/cases/${caseId}/replay`);
        expectStatus(replay, 200);
        expect(replay.body).toMatchObject({ identical: true });
      }
    });

    test('three versions published: each case keeps the rules of the day it started, to the end', async () => {
      test.setTimeout(240_000);
      // Vectors that tell the versions apart, waiting for a person under every version they are started with.
      const telling = scenario.vectors.filter((v) => JSON.stringify(v.expected.v1) !== JSON.stringify(v.expected.v3));
      expect(telling.length).toBeGreaterThanOrEqual(5);
      const open: Array<{ v: (typeof telling)[number]; version: 'v1' | 'v2' | 'v3'; caseId: string }> = [];
      const start = async (version: 'v1' | 'v2' | 'v3') => { for (const v of telling) open.push({ v, version, caseId: await startCase(rm, workflowId, scenario.caseInputs(v.inputs, v.name)) }); };
      await start('v1');
      await publishChange(inst, scenario.model, 'v2');
      await start('v2');
      await publishChange(inst, scenario.model, 'v3');
      await start('v3');

      // All the waiting cases are decided now, long after their rules were replaced: the second decision of each follows the first.
      let reviewed = 0;
      for (const { v, version, caseId } of open) {
        const expected = v.expected[version];
        const outcome = scenario.outcome(expected);
        if (outcome === 'review') { await openTask(inst, caseId); await approveReview(inst, caseId); reviewed += 1; }
        const kase = await waitForCase(inst.bank.adminApi, caseId, (c) => ['approved', 'rejected', 'failed'].includes(c.status), 60_000);
        expect({ vector: v.name, version, status: kase.status }).toEqual({ vector: v.name, version, status: outcome === 'rejected' ? 'rejected' : 'approved' });
        const first = stepResult(kase, scenario.step);
        expect({ vector: v.name, version, ...first }).toEqual({ vector: v.name, version, ...pick(expected, Object.keys(first ?? {})) });
        const { pins, decisions } = await decisionsOf(inst.bank.adminApi, caseId);
        const number = Number(version.slice(1));
        expect(pins[scenario.model].version).toBe(number);
        expect(decisions.map((d) => d.model.version)).toEqual(Array(outcome === 'review' ? 2 : 1).fill(number));
        if (outcome === 'review') {
          const last = stepResult(kase, scenario.finalStep);
          expect({ vector: v.name, version, ...last }).toEqual({ vector: v.name, version, ...pick(expected, Object.keys(last ?? {})) });
        }
        const replay = await inst.bank.adminApi.post(`/decision-evaluations/cases/${caseId}/replay`);
        expect(replay.body).toMatchObject({ identical: true });
      }
      expect(reviewed).toBeGreaterThan(0);

      // The old versions still answer what they answered, and the new one what it should.
      for (const v of scenario.vectors) for (const version of ['v1', 'v2', 'v3'] as const) {
        const res = await systems.post(`/decisions/${scenario.model}/evaluate`, { inputs: v.inputs, decisions: Object.keys(v.expected[version]), version: Number(version.slice(1)) });
        expect({ vector: v.name, version, results: res.body.results }).toEqual({ vector: v.name, version, results: v.expected[version] });
      }
      const versions = await designer.get(`/decisions/${scenario.model}/versions`);
      expect(versions.body.map((x: any) => [x.version, x.status])).toEqual([[3, 'active'], [2, 'retired'], [1, 'retired']]);
      // An audited trail of what was decided, and who published what.
      const audit = await inst.bank.adminApi.get('/audit?action=decision_model.published');
      expect(audit.body.length).toBe(3);
    });
  });
}
