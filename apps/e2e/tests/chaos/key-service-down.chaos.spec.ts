import { test, expect } from '../../support/test';
import { Api, expectStatus } from '../../support/api';
import { deleteTenant } from '../../support/factories';
import { controlFake } from '../../support/fakes';
import { prepareInstitution, waitForCase, type Institution } from '../../support/scenario';
import { killWorker, MEMBERS, openTask, refreshRestartBudget, startCase } from '../../support/decisions';
import { publishWorkflow } from '../../support/workflows';

/** ENC-04: the key service is down. What is in memory goes on; what is not fails, and is never written nor shown plain. */
test.describe('ENC-04 The key service is down', { tag: ['@security', '@ENC-04'] }, () => {
  let inst: Institution;
  test.beforeAll(async () => { await refreshRestartBudget(); inst = await prepareInstitution({ members: MEMBERS }); });
  test.afterAll(async () => { await controlFake('kms', '/outage', { on: false }); await deleteTenant(inst?.bank); });

  test('running institutions go on; after a restart nothing opens until it is back; then every case goes on where it was', async () => {
    test.setTimeout(180_000);
    const workflowId = await publishWorkflow(Api.as(inst.members.designer), JSON.stringify({
      schemaVersion: '1', name: 'Kept', description: 'e2e', version: 1, triggers: [], inputs: [{ id: 'note', name: 'note', type: 'string' }],
      steps: [
        { id: 'start', name: 'Start', type: 'start', events: [{ name: 'finished', outputs: [], next: ['review'] }] },
        { id: 'review', name: 'Review', type: 'review', config: { title: 'Look at {{input.note}}', assignTo: { role: 'reviewer' }, sla: 'PT24H' }, events: [{ name: 'review_approved', outputs: [], next: ['yes'] }, { name: 'review_rejected', outputs: [], next: [] }] },
        { id: 'yes', name: 'Yes', type: 'case.decision', config: { status: 'approved', notifyApplicant: false }, events: [] },
      ],
    }));
    const caseId = await startCase(Api.as(inst.members.rm), workflowId, { note: 'Pterodactyl' });
    const task = await openTask(inst, caseId);

    await controlFake('kms', '/outage', { on: true });
    expectStatus(await inst.bank.adminApi.get(`/cases/${caseId}`), 200);
    expectStatus(await Api.as(inst.members.rm).post(`/workflows/${workflowId}/executions`, { inputs: { note: 'meanwhile' } }), 202);

    await killWorker();
    const blind = await inst.bank.adminApi.get(`/cases/${caseId}`);
    expect(blind.status).toBe(500);
    expect(JSON.stringify(blind.body)).not.toMatch(/Pterodactyl|enc:v1|select /);
    expect((await Api.as(inst.members.rm).post(`/workflows/${workflowId}/executions`, { inputs: { note: 'never plain' } })).status).toBeGreaterThanOrEqual(500);

    await controlFake('kms', '/outage', { on: false });
    await expect.poll(async () => (await inst.bank.adminApi.get(`/cases/${caseId}`)).status, { timeout: 30_000 }).toBe(200);
    expectStatus(await Api.as(inst.members.analyst).post(`/tasks/${task.id}/decision`, { decision: 'approve', reason: 'ok' }), 200);
    expect((await waitForCase(inst.bank.adminApi, caseId, (c) => c.status === 'approved', 40_000)).title).toContain('Kept');
  });
});
