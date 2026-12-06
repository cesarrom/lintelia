import { test, expect } from '../../support/test';
import { Api, expectStatus } from '../../support/api';
import { withOwnerDb } from '../../support/infra';
import { deleteTenant } from '../../support/factories';
import { prepareInstitution, waitForCase, type Institution } from '../../support/scenario';
import {
  approveReview, armFault, clearFaults, decisionsOf, faultsLeft, killWorker, MEMBERS, openTask, pick, publishChange, publishModelV1, publishScenarioWorkflow, refreshRestartBudget, SCENARIOS, startCase, stepResult, waitForWorker, workerPid,
  type FaultPoint,
} from '../../support/decisions';

/**
 * X-10: the worker is killed (`kill -9`, nothing gets to clean up) in the middle of cases that take decisions, at the
 * worst moments and at random ones. Nothing is decided twice, differently or not at all.
 *
 * Its own Playwright project (`bun e2e` runs it after the rest; `bun e2e:chaos` alone): it kills the API of the stack.
 */
for (const scenario of SCENARIOS) {
  test.describe(`X-10 ${scenario.id} ${scenario.workflow}: the worker dies`, { tag: ['@cross-cutting', '@X-10', `@${scenario.id}`] }, () => {
    test.describe.configure({ mode: 'serial' });
    let inst: Institution;
    let workflowId: string;
    let rm: Api;
    const waiting = scenario.vectors.filter((v) => scenario.outcome(v.expected.v1) === 'review');
    const settled = (c: any) => ['approved', 'rejected', 'failed', 'in_review'].includes(c.status) && (c.status !== 'in_review' || c.tasks.length > 0);
    const audit = async (caseId: string, action: string) => (await inst.bank.adminApi.get(`/audit?caseId=${caseId}&action=${action}`)).body as any[];

    test.beforeAll(async () => {
      inst = await prepareInstitution({ members: MEMBERS });
      rm = Api.as(inst.members.rm);
      await publishModelV1(inst, scenario.model);
      workflowId = await publishScenarioWorkflow(Api.as(inst.members.designer), scenario.workflow);
      await refreshRestartBudget();
    });
    test.afterAll(async () => { if (inst) clearFaults(inst.bank.tenant.id); await deleteTenant(inst?.bank); });

    const points: Array<[FaultPoint, string, number]> = [
      ['decision.evaluated', 'after deciding, before anything is written down: it decides again', 0],
      ['decision.recorded', 'after writing the decision down, before Restate knows: it decides again and must agree with what is written', 1],
      ['decision.journaled', 'after Restate journaled it: the case goes on from the journal', 0],
    ];
    for (const [i, [point, what, reevaluated]] of points.entries()) {
      test(`killed ${what}`, async () => {
        test.setTimeout(150_000);
        const v = waiting[i % waiting.length];
        const before = workerPid();
        armFault(point, inst.bank.tenant.id, scenario.step);
        const caseId = await startCase(rm, workflowId, scenario.caseInputs(v.inputs, v.name));
        // The worker kills itself at that very point…
        const after = await waitForWorker(before);
        expect(after).not.toBe(before);
        expect(faultsLeft(inst.bank.tenant.id)).toEqual([]);
        // …and another one finishes the step.
        const kase = await waitForCase(inst.bank.adminApi, caseId, settled, 90_000);
        expect(kase.status).toBe('in_review');
        const values = stepResult(kase, scenario.step);
        expect(values).toEqual(pick(v.expected.v1, Object.keys(values!)));
        expect((await decisionsOf(inst.bank.adminApi, caseId)).decisions).toHaveLength(1);
        expect(await audit(caseId, 'decision.made')).toHaveLength(1);
        const again = await audit(caseId, 'decision.reevaluated');
        expect(again).toHaveLength(reevaluated);
        for (const e of again) expect(e.details).toMatchObject({ identical: true, version: 1 });
        expect(await audit(caseId, 'decision.diverged')).toEqual([]);
        expect(kase.tasks).toHaveLength(1);
        expect((await inst.bank.adminApi.post(`/decision-evaluations/cases/${caseId}/replay`)).body).toMatchObject({ identical: true });
      });
    }

    test('killed twice with 30 cases in flight: every one decides as expected, once', async () => {
      test.setTimeout(240_000);
      const cases = await Promise.all(scenario.vectors.map(async (v) => ({ v, caseId: await startCase(rm, workflowId, scenario.caseInputs(v.inputs, v.name)) })));
      // What the worker had written down when it died (read from the database: the API is gone).
      const decided = () => withOwnerDb(async (sql) => Number((await sql`select count(*) from decision_evaluations where tenant_id = ${inst.bank.tenant.id} and case_id = any(${cases.map((c) => c.caseId)})`)[0].count));
      /** Kill the worker once so many cases have decided: the others are somewhere in between. */
      const killAfter = async (count: number) => {
        const deadline = Date.now() + 60_000;
        while (await decided() < count && Date.now() < deadline) await new Promise((r) => setTimeout(r, 15));
        return (await killWorker(decided)).atKill!;
      };
      const atKills = [await killAfter(1), await killAfter(12)];
      console.log(`      ${atKills[0]} of 30 cases had decided at the first kill, ${atKills[1]} at the second`);
      // In the middle, not before or after.
      expect(atKills[0]).toBeGreaterThan(0);
      expect(atKills[0]).toBeLessThan(30);
      for (const { v, caseId } of cases) {
        const expected = scenario.outcome(v.expected.v1);
        const kase = await waitForCase(inst.bank.adminApi, caseId, settled, 120_000);
        expect({ vector: v.name, status: kase.status }).toEqual({ vector: v.name, status: expected === 'review' ? 'in_review' : expected });
        const values = stepResult(kase, scenario.step);
        expect({ vector: v.name, ...values }).toEqual({ vector: v.name, ...pick(v.expected.v1, Object.keys(values ?? {})) });
        expect((await decisionsOf(inst.bank.adminApi, caseId)).decisions).toHaveLength(1);
        expect(await audit(caseId, 'decision.made')).toHaveLength(1);
        expect(await audit(caseId, 'decision.diverged')).toEqual([]);
        const replay = await inst.bank.adminApi.post(`/decision-evaluations/cases/${caseId}/replay`);
        expect(replay.body).toMatchObject({ identical: true });
      }
      await refreshRestartBudget();
    });

    test('killed while a case waits, two more versions published, killed again as it decides: still by the first version', async () => {
      test.setTimeout(240_000);
      const telling = waiting.find((v) => JSON.stringify(v.expected.v1) !== JSON.stringify(v.expected.v3)) ?? waiting[0];
      const designer = Api.as(inst.members.designer);
      const caseId = await startCase(rm, workflowId, scenario.caseInputs(telling.inputs, telling.name));
      await openTask(inst, caseId, 60_000);
      await killWorker();
      await publishChange(inst, scenario.model, 'v2');
      await killWorker();
      await publishChange(inst, scenario.model, 'v3');
      // The second decision of the case, months later: the worker dies between writing it down and journaling it.
      const before = workerPid();
      armFault('decision.recorded', inst.bank.tenant.id, scenario.finalStep);
      await approveReview(inst, caseId).catch(() => undefined);
      await waitForWorker(before);
      const kase = await waitForCase(inst.bank.adminApi, caseId, (c) => ['approved', 'rejected', 'failed'].includes(c.status), 120_000);
      expect(kase.status).toBe('approved');
      for (const step of [scenario.step, scenario.finalStep]) {
        const values = stepResult(kase, step);
        expect({ step, ...values }).toEqual({ step, ...pick(telling.expected.v1, Object.keys(values ?? {})) });
      }
      const { pins, decisions } = await decisionsOf(inst.bank.adminApi, caseId);
      expect(pins[scenario.model]).toMatchObject({ version: 1 });
      expect(decisions.map((d) => d.model.version)).toEqual([1, 1]);
      const again = await audit(caseId, 'decision.reevaluated');
      expect(again.map((e) => e.details.identical)).toEqual([true]);
      expect((await inst.bank.adminApi.post(`/decision-evaluations/cases/${caseId}/replay`)).body).toMatchObject({ identical: true });
      // A case started now decides with version 3.
      const now = await startCase(rm, workflowId, scenario.caseInputs(telling.inputs, telling.name));
      const fresh = await waitForCase(inst.bank.adminApi, now, settled, 60_000);
      const values = stepResult(fresh, scenario.step);
      expect(values).toEqual(pick(telling.expected.v3, Object.keys(values ?? {})));
      expectStatus(await inst.bank.adminApi.get('/health'), 200);
    });
  });
}
