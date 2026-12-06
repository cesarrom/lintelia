import { test, expect } from '../../support/test';
import { Api, expectStatus } from '../../support/api';
import { addClient, deleteTenant } from '../../support/factories';
import { openAsTenantUser } from '../../support/ui';
import { prepareInstitution, waitForCase, type Institution } from '../../support/scenario';
import { MEMBERS, publishModelV1, publishScenarioWorkflow } from '../../support/decisions';

let inst: Institution;
test.beforeAll(async () => { inst = await prepareInstitution({ members: MEMBERS }); });
test.afterAll(async () => { await deleteTenant(inst?.bank); });

test('an administrator sees how the data is encrypted, and rotates the key', { tag: ['@security', '@ENC-03'] }, async ({ page }) => {
  await openAsTenantUser(page, inst.bank.key, inst.bank.admin, '/app/settings');
  await page.getByRole('tab', { name: 'Security' }).click();
  const card = page.getByTestId('encryption-settings');
  await expect(card.getByTestId('wrapping-key')).toContainText('arn:aws:kms:us-', { timeout: 20_000 });
  await expect(card.getByTestId('key-version')).toContainText(/^1,/);
  await card.getByRole('button', { name: 'Which' }).click();
  await expect(card).toContainText('decision evaluations');
  await card.getByRole('button', { name: 'Rotate the key' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Rotate the key' }).click();
  await expect(card.getByTestId('key-version')).toContainText(/^2,/, { timeout: 15_000 });
});

test('a declined applicant reads the notice in their portal; the team sees it with its deadline', { tag: ['@client', '@compliance', '@DEC-10'] }, async ({ page, browser }) => {
  test.setTimeout(90_000);
  await publishModelV1(inst, 'loan-underwriting');
  const workflowId = await publishScenarioWorkflow(Api.as(inst.members.designer), 'loan-decision');
  const client = await addClient(inst.bank);
  const started = await Api.as(inst.members.rm).post(`/workflows/${workflowId}/executions`, { inputs: { fullName: 'Ada Declined', email: client.email, amount: 5000, termMonths: 24, annualIncome: 9000, monthlyObligations: 100, creditScore: 720, scoreFactors: [], incomeSource: 'employed', dateOfBirth: '1990-01-01', applicationDate: new Date().toISOString().slice(0, 10) } });
  expectStatus(started, 202);
  await waitForCase(inst.bank.adminApi, started.body.caseId, (c) => c.status === 'rejected', 30_000);
  await openAsTenantUser(page, inst.bank.key, client, `/portal/cases/${started.body.caseId}`);
  const notice = page.getByTestId('notice');
  await expect(notice).toContainText('Income insufficient for amount of credit requested', { timeout: 20_000 });
  await expect(notice).toContainText('Equal Credit Opportunity Act');
  await expect(notice).not.toContainText('due');
  const other = await (await browser.newContext()).newPage();
  await openAsTenantUser(other, inst.bank.key, inst.members.mlro, `/app/cases/${started.body.caseId}`);
  await expect(other.getByTestId('notice')).toContainText('due', { timeout: 20_000 });
  await other.getByTestId('notice').getByRole('button').first().click();
  await expect(other.getByTestId('notice')).toContainText('a personal loan of $5,000.00');
  await other.context().close();
});
