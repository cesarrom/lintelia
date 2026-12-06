import type { Page } from '@playwright/test';
import { test, expect } from '../../support/test';
import { Api, expectStatus } from '../../support/api';
import { deleteTenant } from '../../support/factories';
import { openAsTenantUser } from '../../support/ui';
import { prepareInstitution, waitForCase, type Institution } from '../../support/scenario';
import { MEMBERS, publishModelV1, publishScenarioWorkflow, SCENARIOS, startCase } from '../../support/decisions';

/** DEC-07 / DEC-08: decision models in the back office: edit, try, check, publish; what a case decided, taken again. */
let inst: Institution;
test.beforeAll(async () => { inst = await prepareInstitution({ members: MEMBERS }); });
test.afterAll(async () => { await deleteTenant(inst?.bank); });

/** Open the logic of an element from the diagram, as the modeler does: its drill-down mark. */
const drill = async (page: Page, name: string) => {
  await page.getByTestId('view-drd').click();
  await page.locator(`[data-testid=drd-node][data-name="${name}"]`).getByTestId('drill-down').click();
  await expect(page.getByTestId('element-title')).toHaveValue(name);
};
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: false }).first().click();

test.describe('DEC-07 Edit a decision model', { tag: ['@flow-designer', '@DEC-07'] }, () => {
  test.describe.configure({ mode: 'serial' });
  test('from a template: a change opens a gap, the gap becomes a rule, values are tried as they are typed, and it is submitted', async ({ page }) => {
    test.setTimeout(120_000);
    await openAsTenantUser(page, inst.bank.key, inst.members.designer, '/app/decisions');
    await page.getByRole('button', { name: 'New from template' }).click();
    await page.locator('[data-testid=decision-template][data-template=loan-underwriting]').getByRole('button', { name: 'Use template' }).click();
    await expect(page.getByTestId('decision-editor')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('check-status')).toHaveAttribute('data-publishable', 'true');
    await expect(page.getByTestId('drd-node')).toHaveCount(27);
    // The notation: information, knowledge and authority requirements.
    for (const kind of ['information', 'knowledge', 'authority']) await expect(page.locator(`[data-testid=drd-edge][data-kind=${kind}]`).first()).toBeAttached();

    // The first example is being tried: the diagram shows the results, the table the rule that applies.
    await expect(page.locator('[data-testid=drd-node][data-name="Outcome"]').getByTestId('drd-result')).toHaveText('approve');
    await drill(page, 'Credit Band');
    await expect(page.locator('[data-testid=rule][data-matched]')).toHaveCount(1);
    await tab(page, 'Test');
    await expect(page.locator('[data-testid=try-result][data-decision="Outcome"]')).toHaveText('approve');
    await page.locator('[data-testid=try-input][data-input="Credit Score"]').fill('600');
    await expect(page.locator('[data-testid=try-result][data-decision="Credit Band"]')).toHaveText('D');
    await expect(page.locator('[data-testid=try-result][data-decision="Outcome"]')).toHaveText('refer');
    await expect(page.getByTestId('rule').nth(3)).toHaveAttribute('data-matched', 'true');
    await page.getByTestId('save-example').click();
    await expect(page.getByTestId('example')).toHaveCount(6);

    // Band A from 780: nobody covers 760 to 780 any more.
    await page.getByTestId('rule').first().getByTestId('cell-when').fill('[780..850]');
    await expect(page.getByTestId('check-status')).toHaveAttribute('data-publishable', 'false');
    await expect(page.getByTestId('gap').first()).toContainText('[760..779]');
    await expect(page.getByTestId('publish-decision')).toBeDisabled();
    await page.getByTestId('add-rule-for-gap').first().click();
    await page.getByTestId('rule').last().getByTestId('cell-then').fill('"B"');
    await expect(page.getByTestId('check-status')).toHaveAttribute('data-publishable', 'true');
    // Two rules at once: the conflict is shown, with the values it happens for.
    await page.getByTestId('rule').last().getByTestId('cell-when').fill('[750..779]');
    await expect(page.getByTestId('overlap').first()).toContainText('Rules 2 and 7');
    await page.getByTestId('rule').last().getByTestId('cell-when').fill('[760..779]');
    // A mistake is explained in its cell.
    await page.getByTestId('rule').last().getByTestId('cell-then').fill('B');
    await expect(page.getByTestId('rule').last().getByTestId('cell-then')).toHaveAttribute('title', /"B" is not known here/);
    // Undone and done again.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByTestId('rule').last().getByTestId('cell-then')).toHaveValue('"B"');

    await page.getByTestId('publish-decision').click();
    await page.getByLabel('Note').fill('Band A from 780');
    await page.getByTestId('confirm-publish').click();
    await expect(page.getByTestId('review-badge')).toBeVisible();
    await expect(page.getByTestId('publish-decision')).toBeDisabled();
    // Whoever submitted it does not approve it.
    await expect(page.getByTestId('review-obstacle')).toContainText('You submitted it');
    await expect(page.getByTestId('approve-decision')).toHaveCount(0);
  });

  test('compliance reads what changed and what the law permits, and approves; a reviewer has no decisions menu', async ({ page, browser }) => {
    await openAsTenantUser(page, inst.bank.key, inst.members.mlro, '/app/decisions');
    await expect(page.locator('[data-testid=decision-row][data-key=loan-underwriting]').getByTestId('row-review')).toBeVisible({ timeout: 20_000 });
    await page.locator('[data-testid=decision-row][data-key=loan-underwriting]').click();
    await expect(page.getByTestId('decision-editor')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('save-draft')).toHaveCount(0);
    await expect(page.getByTestId('publish-decision')).toHaveCount(0);
    // It opens on what waits for them.
    const review = page.getByTestId('review-panel');
    await expect(review).toContainText('Band A from 780');
    await expect(review).toContainText('legal capacity to contract');
    await expect(review.getByTestId('review-changes')).toContainText('Decision "Credit Band" added');
    await expect(page.getByTestId('reject-decision')).toBeDisabled();
    await drill(page, 'Credit Band');
    await expect(page.getByTestId('rule').first().getByTestId('cell-when')).toHaveAttribute('readonly', '');
    await review.getByTestId('approve-decision').click();
    await expect(page.getByTestId('active-version')).toHaveText('v1');
    await tab(page, 'Versions');
    await expect(page.getByTestId('version')).toContainText('Band A from 780');
    await expect(page.getByTestId('version')).toContainText(`approved by ${inst.members.mlro.email}`);
    const model = await Api.as(inst.members.designer).get('/decisions/loan-underwriting/versions/1');
    expect(model.body.model.decisions.find((d: any) => d.name === 'Credit Band').logic.rules.at(-1)).toMatchObject({ when: ['[760..779]'], then: ['"B"'] });
    expect(model.body.model.tests).toHaveLength(6);

    const other = await (await browser.newContext()).newPage();
    await openAsTenantUser(other, inst.bank.key, inst.members.analyst);
    await expect(other.getByRole('link', { name: 'Tasks' })).toBeVisible({ timeout: 20_000 });
    await expect(other.getByRole('link', { name: 'Decisions' })).toHaveCount(0);
    await other.context().close();
  });
});

test.describe('DEC-11 The modeler', { tag: ['@flow-designer', '@DEC-11'] }, () => {
  test.describe.configure({ mode: 'serial' });
  test('a diagram drawn from the palette and the context pad: created, connected, renamed, annotated, deleted, undone', async ({ page }) => {
    test.setTimeout(120_000);
    await openAsTenantUser(page, inst.bank.key, inst.members.designer, '/app/decisions');
    await page.getByRole('button', { name: 'New decision' }).click();
    await page.getByLabel('Name').fill('Overdraft limit');
    await page.getByLabel('Used for').selectOption('deposits');
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByTestId('drd-node')).toHaveCount(2, { timeout: 20_000 });
    const node = (name: string) => page.locator(`[data-testid=drd-node][data-name="${name}"]`);
    const canvas = page.getByTestId('drd');
    const spot = async (x: number, y: number) => { const b = (await canvas.boundingBox())!; return { x: b.x + b.width * x, y: b.y + b.height * y }; };

    // Click a shape, then the canvas; the name is typed where it stands.
    await page.getByTestId('create-decision').click();
    const at = await spot(0.25, 0.2);
    await page.mouse.click(at.x, at.y);
    await page.getByLabel('Name', { exact: true }).fill('Fee');
    await page.keyboard.press('Enter');
    await expect(node('Fee')).toBeVisible();
    // Or drag it in.
    await page.getByTestId('create-input').dragTo(canvas, { targetPosition: { x: 260, y: 420 } });
    await page.getByLabel('Name', { exact: true }).fill('Months Open');
    await page.keyboard.press('Enter');
    await expect(node('Months Open')).toBeVisible();
    // Connect: from one, to the other.
    await page.getByRole('button', { name: 'Connect (C)' }).click();
    await node('Months Open').click();
    await node('Fee').click();
    await expect(page.locator('[data-testid=drd-edge][data-kind=information]')).toHaveCount(2);
    // The context pad of what is selected: an input it requires, a knowledge source, a note.
    await node('Outcome').click();
    await page.getByRole('button', { name: 'Add an input it requires' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Overdrafts Last Year');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-testid=drd-edge][data-kind=information]')).toHaveCount(3);
    await node('Outcome').click();
    await page.getByRole('button', { name: 'Add a knowledge source' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Fee policy');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-testid=drd-edge][data-kind=authority]')).toHaveCount(1);
    await node('Outcome').click();
    await page.getByRole('button', { name: 'Annotate' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Reviewed each quarter');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-testid=drd-edge][data-kind=association]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Fit the diagram' }).click();
    await node('Fee').click();
    await page.getByRole('button', { name: 'Append a decision that requires it' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Total');
    await page.keyboard.press('Enter');
    // Renamed where it stands: every expression follows.
    await node('Outcome').dblclick();
    await page.getByLabel('Name', { exact: true }).fill('Limit');
    await page.keyboard.press('Enter');
    await expect(node('Limit')).toBeVisible();
    await node('Total').click();
    await page.keyboard.press('Delete');
    await expect(node('Total')).toHaveCount(0);
    await page.keyboard.press('Control+z');
    await expect(node('Total')).toBeVisible();
    await page.keyboard.press('Control+Shift+z');
    await expect(node('Total')).toHaveCount(0);
    // Moved: kept where it was put.
    const box = (await node('Limit').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 10);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height + 20, { steps: 6 });
    await page.mouse.up();
    await page.getByTestId('save-draft').click();
    await expect(page.getByTestId('save-draft')).toBeDisabled();
    const saved = (await Api.as(inst.members.designer).get('/decisions/overdraft-limit')).body.model;
    expect(saved.inputs.map((i: any) => i.name)).toEqual(['Amount', 'Months Open', 'Overdrafts Last Year']);
    expect(saved.decisions.map((d: any) => d.name)).toEqual(['Limit', 'Fee']);
    expect(saved.decisions[1].requires.inputs).toEqual([saved.inputs[1].id]);
    expect(saved.annotations).toMatchObject([{ text: 'Reviewed each quarter', about: saved.decisions[0].id }]);
    expect(Object.keys(saved.layout).length).toBeGreaterThanOrEqual(7);
  });

  test('a table: hit policy in the corner, columns, rules, choices instead of FEEL, menus, keys, cells of a spreadsheet', async ({ page }) => {
    test.setTimeout(120_000);
    await openAsTenantUser(page, inst.bank.key, inst.members.designer, '/app/decisions/overdraft-limit');
    await expect(page.getByTestId('drd-node').first()).toBeVisible({ timeout: 20_000 });
    await drill(page, 'Limit');
    const rule = (n: number) => page.getByTestId('rule').nth(n);
    await page.getByTestId('hit-policy').click();
    await page.getByTestId('policy-F').click();
    await expect(page.getByTestId('hit-policy')).toHaveAttribute('data-policy', 'F');
    // Another condition, on the input added before.
    await page.getByTestId('add-input-column').click();
    await expect(page.getByTestId('column-input').nth(1)).toContainText('Overdrafts Last Year');
    await expect(rule(0).getByTestId('cell-when')).toHaveCount(2);
    // Chosen instead of written: between, compared, and from the values of the column.
    await rule(0).getByTestId('cell-when').first().hover();
    await rule(0).getByTestId('simple-edit').first().click();
    await page.getByRole('button', { name: 'Between' }).click();
    await page.getByLabel('From', { exact: true }).fill('100');
    await page.getByLabel('To', { exact: true }).fill('500');
    await page.keyboard.press('Escape');
    await expect(rule(0).getByTestId('cell-when').first()).toHaveValue('[100..500]');
    await rule(0).getByTestId('cell-then').focus();
    await page.keyboard.press('F2');
    await page.getByTestId('result-form').getByText('refer').click();
    await page.keyboard.press('Escape');
    await expect(rule(0).getByTestId('cell-then')).toHaveValue('"refer"');
    // Values of the output, as chips.
    await page.getByTestId('column-output').click();
    await page.getByLabel('Add a value').fill('decline');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('column-output')).toContainText('"decline"');
    // The menu of a rule, and of its column.
    await rule(1).getByTestId('rule-menu').click();
    await page.getByRole('menuitem', { name: 'Duplicate' }).click();
    await expect(page.getByTestId('rule')).toHaveCount(3);
    await rule(0).getByTestId('cell-when').first().click({ button: 'right' });
    await page.getByTestId('table-menu').getByRole('menuitem', { name: 'Add above' }).click();
    await expect(page.getByTestId('rule')).toHaveCount(4);
    // Keys: enter goes down, and adds a rule at the end.
    await rule(3).getByTestId('cell-when').first().focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('rule')).toHaveCount(5);
    // Cells of a spreadsheet, pasted from the first cell on.
    await rule(4).getByTestId('cell-when').first().evaluate((el) => {
      const data = new DataTransfer();
      data.setData('text/plain', '> 1000\t> 3\t"decline"\tToo many\n> 500\t-\t"refer"\n-\t-\t"approve"\n');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(page.getByTestId('rule')).toHaveCount(7);
    await expect(rule(4).getByTestId('cell-annotation')).toHaveValue('Too many');
    // Dragged to another place.
    await rule(6).getByTestId('rule-menu').dragTo(rule(0).getByTestId('rule-menu'));
    await expect(rule(0).getByTestId('cell-then')).toHaveValue('"approve"');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(rule(6).getByTestId('cell-then')).toHaveValue('"approve"');
    // Tabs at the bottom, and back to the diagram.
    await expect(page.getByTestId('view-logic')).toHaveText('Limit');
    await page.getByTestId('view-drd-button').click();
    await expect(page.getByTestId('drd')).toBeVisible();
  });

  test('expressions with names proposed; the DMN file, edited; a prohibited basis explained where it is', async ({ page }) => {
    test.setTimeout(120_000);
    await openAsTenantUser(page, inst.bank.key, inst.members.designer, '/app/decisions/overdraft-limit');
    await expect(page.getByTestId('drd-node').first()).toBeVisible({ timeout: 20_000 });
    await drill(page, 'Fee');
    await page.getByLabel('Kind of logic').selectOption('literal');
    await page.getByTestId('literal').fill('if Mon');
    await page.getByTestId('feel-suggestions').getByText('Months Open').click();
    await expect(page.getByTestId('literal')).toHaveValue('if Months Open');
    await page.getByTestId('literal').fill('if Months Open < 12 then 0 else');
    await expect(page.getByTestId('logic-view')).toContainText('An expression is missing');
    await page.getByTestId('literal').fill('if Months Open < 12 then 0 else 35');
    await page.getByLabel('Result type').selectOption('number');

    await page.getByTestId('view-xml').click();
    const xml = await page.getByLabel('DMN XML').inputValue();
    expect(xml).toContain('<decision ');
    await page.getByLabel('DMN XML').fill(xml.replace('else 35', 'else 30'));
    await page.getByTestId('apply-xml').click();
    await drill(page, 'Fee');
    await expect(page.getByTestId('literal')).toHaveValue(/else 30$/);
    await page.getByTestId('view-xml').click();
    await page.getByLabel('DMN XML').fill('<definitions');
    await page.getByTestId('apply-xml').click();
    await expect(page.getByTestId('xml-error')).toBeVisible();

    await page.getByTestId('view-drd').click();
    await page.locator('[data-testid=drd-node][data-name="Months Open"]').dblclick();
    await page.getByLabel('Name', { exact: true }).fill('Religion');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('check-status')).toHaveAttribute('data-publishable', 'false');
    await tab(page, 'Checks');
    await expect(page.locator('[data-testid=problem][data-code=prohibited_basis]')).toContainText('Fla. Stat. 655.0323');
    await page.getByTestId('view-drd').click();
    await page.keyboard.press('Control+z');
    await expect(page.locator('[data-testid=drd-node][data-name="Months Open"]')).toBeVisible();
  });
});

test.describe('DEC-08 Decisions in the workflow editor and on the case', { tag: ['@flow-designer', '@reviewer', '@DEC-08'] }, () => {
  test('a DMN decision is a node: dragged in with its model, configured, one branch per value, opened in the modeler over the workflow', async ({ page }) => {
    test.setTimeout(120_000);
    await publishModelV1(inst, 'card-dispute');
    const workflowId = await publishScenarioWorkflow(Api.as(inst.members.designer), 'card-dispute');
    await openAsTenantUser(page, inst.bank.key, inst.members.designer, `/app/workflows/${workflowId}`);
    const node = page.locator('[data-node-id=triage]');
    await expect(node).toBeVisible({ timeout: 20_000 });
    await expect(node).toContainText('DMN decision');
    await expect(node.getByTestId('decision-preview')).toContainText('Card dispute triage');
    await expect(node.getByTestId('node-event')).toHaveCount(7);
    await node.getByRole('button', { name: /Configure/ }).click();
    const form = page.getByTestId('decision-step-form');
    await expect(form.getByLabel('Input Amount')).toHaveValue('= input.amount');
    // Chosen again, the inputs are matched by name.
    await form.getByLabel('Decision model *').selectOption('');
    await form.getByLabel('Decision model *').selectOption('card-dispute');
    await form.getByRole('button', { name: 'Match by name' }).click();
    await expect(form.getByLabel('Input Statement Date')).toHaveValue('= input.statementDate');
    await expect(form.getByLabel('Input Disputes Last Year')).toHaveValue('= input.disputesLastYear');
    await form.getByLabel('Branch on').selectOption('In Time');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(node.getByTestId('node-event')).toHaveText(['failed', 'no_match', 'true', 'false']);

    // The model itself, over the workflow, and back.
    await node.getByTestId('node-open-modeler').click();
    const overlay = page.getByTestId('modeler-overlay');
    await expect(overlay.getByTestId('drd-node').first()).toBeVisible({ timeout: 20_000 });
    await overlay.locator('[data-testid=drd-node][data-name="Route"]').getByTestId('drill-down').click();
    await expect(overlay.getByTestId('rule')).toHaveCount(6);
    await overlay.getByTestId('modeler-done').click();
    await expect(overlay).toHaveCount(0);
    // From the palette, with its model, its inputs and its branches.
    await page.locator('[data-testid=palette-decision][data-key=card-dispute]').click();
    await expect(page.locator('[data-node-type=decision]')).toHaveCount(3);
  });

  test('a decision made from the node: its inputs are those of the workflow, its answers the branches, its table opens', async ({ page }) => {
    test.setTimeout(120_000);
    const created = await Api.as(inst.members.designer).post('/workflows', { yaml: JSON.stringify({
      schemaVersion: '1', name: 'Limit increase', description: 'e2e', version: 1, triggers: [],
      inputs: [{ id: 'fullName', name: 'fullName', type: 'string' }, { id: 'monthlyIncome', name: 'monthlyIncome', type: 'number' }, { id: 'hasDefaults', name: 'hasDefaults', type: 'boolean' }],
      steps: [{ id: 'start', name: 'Start', type: 'start', events: [{ name: 'finished', next: ['yes'] }] }, { id: 'yes', name: 'Yes', type: 'case.decision', config: { status: 'approved' }, events: [] }],
    }) });
    expectStatus(created, 201);
    await openAsTenantUser(page, inst.bank.key, inst.members.designer, `/app/workflows/${created.body.id}`);
    await expect(page.locator('[data-node-id=yes]')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'DMN decision' }).click();
    const node = page.locator('[data-node-type=decision]');
    await expect(node).toContainText('Choose a decision, or make one');
    await node.getByRole('button', { name: /Configure/ }).click();
    await page.getByTestId('create-decision').click();
    const form = page.getByTestId('new-decision-form');
    await form.getByLabel('Name', { exact: true }).fill('Limit increase');
    await form.getByLabel('Used for').selectOption('internal');
    await form.getByLabel('Answers').fill('raise, keep');
    // Who it is about is not decided on.
    await expect(form.getByLabel('Full Name')).not.toBeChecked();
    await form.getByTestId('create-and-open').click();
    const overlay = page.getByTestId('modeler-overlay');
    await expect(overlay.getByTestId('drd-node')).toHaveCount(3, { timeout: 20_000 });
    await overlay.locator('[data-testid=drd-node][data-name="Outcome"]').getByTestId('drill-down').click();
    await overlay.getByTestId('rule').first().getByTestId('cell-when').first().fill('>= 3000');
    await overlay.getByTestId('rule').first().getByTestId('cell-when').nth(1).fill('false');
    await overlay.getByTestId('add-rule').click();
    await overlay.getByTestId('rule').nth(1).getByTestId('cell-then').fill('"keep"');
    await expect(overlay.getByTestId('check-status')).toHaveAttribute('data-publishable', 'true');
    await overlay.getByTestId('publish-decision').click();
    await page.getByLabel('Note').fill('First version');
    await page.getByTestId('confirm-publish').click();
    await expect(overlay.getByTestId('review-badge')).toBeVisible();
    await overlay.getByTestId('modeler-done').click();
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(node.getByTestId('node-event')).toHaveText(['failed', 'no_match', 'raise', 'keep']);
    await expect(node.getByTestId('decision-preview')).toContainText('draft');
    // Approved meanwhile: the node says so, and the workflow can use it.
    expectStatus(await Api.as(inst.members.mlro).post('/decisions/limit-increase/review/approve'), 200);
    await page.reload();
    await page.getByTestId('workflow-node').first().waitFor();
    const validation = await Api.as(inst.members.designer).get(`/workflows/${created.body.id}/validation`);
    expectStatus(validation, 200);
    const taken = await Api.as(inst.members.systems).post('/decisions/limit-increase/evaluate', { inputs: { 'Monthly Income': 4000, 'Has Defaults': false } });
    expect(taken.body.results).toEqual({ Outcome: 'raise' });
  });

  test('a case shows what it decided, on what, by which rules, and takes it again', async ({ page }) => {
    test.setTimeout(90_000);
    const scenario = SCENARIOS.find((s) => s.model === 'customer-risk')!;
    await publishModelV1(inst, scenario.model);
    const workflowId = await publishScenarioWorkflow(Api.as(inst.members.designer), scenario.workflow);
    const vector = scenario.vectors.find((v) => v.name === 'domestic PEP')!;
    const caseId = await startCase(Api.as(inst.members.rm), workflowId, scenario.caseInputs(vector.inputs, 'Dana Domestic'));
    await waitForCase(inst.bank.adminApi, caseId, (c) => c.tasks.length > 0, 30_000);
    // The reviewer working the case sees it too.
    await openAsTenantUser(page, inst.bank.key, inst.members.mlro, `/app/cases/${caseId}`);
    const card = page.getByTestId('case-rules');
    await expect(card).toContainText('Customer risk rating', { timeout: 20_000 });
    await card.getByTestId('rule-decision').getByRole('button').first().click();
    await expect(card).toContainText('PEP Status');
    await expect(card).toContainText('Risk Score');
    await card.getByTestId('replay-decisions').click();
    await expect(card.getByTestId('replay-result')).toHaveAttribute('data-identical', 'true');
    expectStatus(await inst.bank.adminApi.get(`/audit?caseId=${caseId}&action=decision.replayed`), 200);
  });
});
