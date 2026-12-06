import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, type Page } from '../../support/test';
import { Api, expectStatus } from '../../support/api';
import { DEFAULT_PASSWORD, deleteTenant, uniqueEmail } from '../../support/factories';
import { bankingCustomer, installBankingApp, systemApi } from '../../support/client-app';
import { borrowModules, bundle, exportMobile, install, nativeBundle, prebuild, startApp, typeCheck, unpack, type RunningApp } from '../../support/mobile';
import { controlFake, fakeRecords } from '../../support/fakes';
import { publishWorkflow } from '../../support/workflows';
import { pdfBytes } from '../../support/uploads';
import { waitForCase } from '../../support/scenario';
import { withOwnerDb } from '../../support/infra';
import type postgres from 'postgres';
import { prepareInstitution, type Institution } from '../../support/scenario';

/**
 * APP-14: the exported React Native project, as an institution would use it: unzip, `npm install`, compile for iOS and
 * Android, start it (`expo start`) and use the app as a client against the running platform (through react-native-web: the
 * same screens, without a simulator). Part of every full `bun e2e`, alone with `bun e2e:mobile`; the first run downloads the project's dependencies from the npm registry.
 */
test.describe('APP-14 The mobile app compiles and works', { tag: ['@client', '@APP-14'] }, () => {
  test.describe.configure({ mode: 'serial' });
  let inst: Institution;
  let dir: string;
  let web: RunningApp;
  let system: Api;

  test.beforeAll(async () => {
    test.setTimeout(1_200_000);
    inst = await prepareInstitution({ members: { designer: 'flow_designer' } });
    await installBankingApp(Api.as(inst.members.designer));
    system = await systemApi(inst.bank, ['clients:provision', 'clients:records', 'clients:read']);
    const zip = await exportMobile({ token: inst.members.designer.token, tenant: inst.bank.key });
    expect(zip.status).toBe(200);
    dir = unpack(zip.bytes, 'banking');
    install(dir);
  });
  test.afterAll(async () => { await web?.stop(); await deleteTenant(inst?.bank); });

  test('it type-checks in strict mode', () => {
    test.setTimeout(300_000);
    typeCheck(dir);
  });

  test('its JavaScript compiles for Android and iOS (Metro, Hermes bytecode)', () => {
    test.setTimeout(900_000);
    bundle(dir);
    for (const platform of ['android', 'ios']) {
      const out = join(dir, 'dist/_expo/static/js', platform);
      const file = readdirSync(out).find((f) => f.endsWith('.hbc'));
      expect(file, `${platform} bytecode`).toBeTruthy();
      expect(statSync(join(out, file!)).size).toBeGreaterThan(1_000_000);
      // Hermes bytecode, not text.
      expect([...readFileSync(join(out, file!)).subarray(0, 4)]).toEqual([0xc6, 0x1f, 0xbc, 0x03]);
    }
  });

  test('the native projects are generated with the institution\'s identifiers', () => {
    test.setTimeout(300_000);
    prebuild(dir);
    expect(readFileSync(join(dir, 'android/app/build.gradle'), 'utf8')).toMatch(/applicationId 'com\.[a-z0-9]+\.app'/);
    const xcode = readdirSync(join(dir, 'ios')).find((f) => f.endsWith('.xcodeproj'))!;
    expect(readFileSync(join(dir, 'ios', xcode, 'project.pbxproj'), 'utf8')).toMatch(/PRODUCT_BUNDLE_IDENTIFIER = "?com\.[a-z0-9]+\.app/);
    expect(readFileSync(join(dir, 'android/app/src/main/AndroidManifest.xml'), 'utf8')).toContain('android.permission.CAMERA');
  });

  test('the dealer finance app of another institution compiles as well', async () => {
    test.setTimeout(300_000);
    const login = await Api.anonymous('demo-auto').post('/auth/login', { email: 'designer@demo-auto.test', password: process.env.SEED_PASSWORD ?? 'lintelia-dev-password' });
    test.skip(login.status !== 200, 'Demo Auto Finance is not installed here');
    const zip = await exportMobile({ token: login.body.token, tenant: 'demo-auto' });
    test.skip(zip.status !== 200, 'Demo Auto Finance has no published app here');
    const other = unpack(zip.bytes, 'dealer');
    borrowModules(dir, other);
    typeCheck(other);
  });

  const signIn = async (page: Page, email: string) => {
    await page.goto(web.url);
    await page.getByTestId('sign-in-switch').click();
    await page.getByTestId('sign-in-email').fill(email);
    await page.getByTestId('sign-in-password').fill(DEFAULT_PASSWORD);
    await page.getByTestId('sign-in-submit').click();
  };

  test('it starts: the development server answers browsers and phones', async ({ page }) => {
    test.setTimeout(600_000);
    web = await startApp(dir);
    // What a phone with the development build would load.
    for (const platform of ['android', 'ios'] as const) {
      const native = await nativeBundle(web, platform);
      expect(native.status, web.log().slice(-2000)).toBe(200);
      expect(native.source.length).toBeGreaterThan(1_000_000);
      expect(native.source).toContain('expo-notifications');
    }
    // The browser: compiled on the first visit, nothing failing on the way.
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(web.url, { timeout: 300_000 });
    await expect(page.getByTestId('sign-in-email')).toBeVisible({ timeout: 300_000 });
    expect(errors).toEqual([]);
  });

  test('a customer signs in, sees their accounts and moves money', async ({ page }) => {
    test.setTimeout(120_000);
    const casey = await bankingCustomer(inst.bank, system, { name: 'Casey Pocket', current: 1200, savings: 300 });
    // As the app keeps it: the session of a client who signed in.
    await page.addInitScript((s) => localStorage.setItem('lintelia.session', s), JSON.stringify(casey.session));
    await page.goto(web.url);
    await expect(page.getByTestId('hero-value')).toHaveText('$1,500.00', { timeout: 20_000 });
    await expect(page.getByTestId('account-card')).toHaveCount(2);

    await page.getByTestId('quick-action').filter({ hasText: 'Move money' }).click();
    await expect(page.getByTestId('screen-title')).toHaveText('Move money between your accounts', { timeout: 15_000 });
    await page.getByRole('combobox', { name: 'From' }).click();
    await page.getByTestId('option-cur-1').click();
    await page.getByRole('combobox', { name: 'To' }).click();
    await page.getByTestId('option-sav-1').last().click();
    // The same rules as the API: nothing leaves without an amount.
    await page.getByTestId('screen-button-continue').click();
    await expect(page.getByText('Required').first()).toBeVisible();
    await page.getByLabel('Amount ($)').fill('200');
    await page.getByTestId('screen-button-continue').click();
    await expect(page.getByTestId('screen-button-move')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('screen-button-move').click();
    await expect(page.getByTestId('journey-done-title')).toHaveText('Money moved', { timeout: 40_000 });
    await page.getByTestId('journey-finish').click();
    const records = await system.get(`/clients/ext:${casey.externalId}/records/accounts`);
    expect(Object.fromEntries(records.body.map((r: any) => [r.key, (r.data ?? r).balance]))).toEqual({ 'cur-1': 1000, 'sav-1': 500 });
    await expect(page.getByTestId('account-balance').filter({ hasText: '$1,000.00', visible: true }).first()).toBeVisible({ timeout: 25_000 });
  });

  test('a newcomer signs up with the consents the institution asks for; a wrong password is refused', async ({ page }) => {
    const email = uniqueEmail('pocket', 'customers.example');
    await page.goto(web.url);
    await page.getByTestId('sign-up-switch').click();
    await page.getByTestId('sign-up-name').fill('Nina Newcomer');
    await page.getByTestId('sign-in-email').fill(email);
    await page.getByTestId('sign-in-password').fill(DEFAULT_PASSWORD);
    await expect(page.getByTestId('sign-in-submit')).toBeDisabled();
    await page.getByTestId('consent-terms').click();
    await page.getByTestId('consent-privacy').click();
    await page.getByTestId('sign-in-submit').click();
    // Not a customer yet: the home invites to open an account.
    await expect(page.getByTestId('callout')).toContainText('Open your first account', { timeout: 20_000 });
    const me = await inst.bank.adminApi.get('/clients');
    expect(me.body.some((c: any) => c.email === email)).toBe(true);

    await page.getByTestId('tab-profile').click();
    await page.getByTestId('sign-out').click();
    await page.getByTestId('sign-in-switch').click();
    await page.getByTestId('sign-in-email').fill(email);
    await page.getByTestId('sign-in-password').fill('not-the-password');
    await page.getByTestId('sign-in-submit').click();
    await expect(page.getByRole('alert')).toBeVisible();
  });

  test('what the institution publishes later appears in the installed app', async ({ page }) => {
    const designer = Api.as(inst.members.designer);
    const current = (await designer.get('/client-apps/current')).body;
    const definition = structuredClone(current.draft);
    definition.pages[definition.home].widgets.unshift({ id: 'w-news', type: 'callout', props: { title: 'New: branches open on Saturdays', text: 'From 9 to 1.', tone: 'info' } });
    expectStatus(await designer.put('/client-apps/current/draft', { definition }), 200);
    expectStatus(await designer.post('/client-apps/current/publish'), 200);
    const casey = await bankingCustomer(inst.bank, system, { name: 'Later Larry' });
    await page.addInitScript((s) => localStorage.setItem('lintelia.session', s), JSON.stringify(casey.session));
    await page.goto(web.url);
    await expect(page.getByText('New: branches open on Saturdays')).toBeVisible({ timeout: 20_000 });
  });

  test('a client of the institution signs in with a password', async ({ page }) => {
    const email = uniqueEmail('pw', 'customers.example');
    expectStatus(await Api.anonymous(inst.bank.key).post('/auth/register', { email, password: DEFAULT_PASSWORD, name: 'Pat Password', profile: {}, consents: [{ key: 'terms', version: '2026-01' }, { key: 'privacy', version: '2026-01' }] }), 201);
    await signIn(page, email);
    await expect(page.getByText('Welcome back, Pat')).toBeVisible({ timeout: 20_000 });
  });

  test('a form the institution sends is filled in the app: its pages, its rules, a file, what the API refuses', { tag: '@APP-15' }, async ({ page }) => {
    test.setTimeout(180_000);
    const designer = Api.as(inst.members.designer);
    const component = (id: string, type: string, label: string, extra: Record<string, unknown> = {}) => ({ id, type, config: { type, propertyName: id, label, required: true, ...extra } });
    const form = await designer.post('/forms', {
      name: `Employment ${Date.now()}`,
      config: {
        id: 'employment', name: 'Employment', description: 'For your file', variables: {},
        components: [
          component('employer', 'text', 'Employer', { validation: { minLength: 3 } }),
          component('kind', 'radio', 'Contract', { options: [{ label: 'Permanent', value: 'permanent' }, { label: 'Temporary', value: 'temporary' }] }),
          component('since', 'date', 'Since', { validation: { maxDate: '2026-01-01' } }),
          { id: 'p2', type: 'pageSeparator', config: { type: 'pageSeparator', title: 'Income', description: 'Before taxes' } },
          component('income', 'number', 'Monthly income', { validation: { min: 100, max: 100000 } }),
          component('extras', 'multiselect', 'Other income', { required: false, source: { type: 'static', options: [{ label: 'Rent', value: 'rent' }, { label: 'Dividends', value: 'dividends' }] } }),
          component('payslip', 'file', 'Payslip', { multiple: false }),
          component('true', 'checkbox', 'I confirm it is true', { text: 'I confirm it is true' }),
        ],
      },
    });
    expectStatus(form, [200, 201]);
    const workflowId = await publishWorkflow(designer, JSON.stringify({
      schemaVersion: '1', name: `Form ${Date.now()}`, description: 'e2e', version: 1, triggers: [], inputs: [{ id: 'email', name: 'email', type: 'string', required: true }],
      steps: [
        { id: 'start', name: 'Start', type: 'start', events: [{ name: 'finished', outputs: [], next: ['details'] }] },
        { id: 'details', name: 'Employment details', type: 'form.request', config: { formId: form.body.id, title: 'Tell us about your employment' }, events: [{ name: 'submitted', outputs: [], next: ['end'] }, { name: 'expired', outputs: [], next: ['end'] }] },
        { id: 'end', name: 'Done', type: 'case.decision', config: { status: 'completed', notifyApplicant: false }, events: [] },
      ],
    }));
    const casey = await bankingCustomer(inst.bank, system, { name: 'Fern Form' });
    const started = await inst.bank.adminApi.post(`/workflows/${workflowId}/executions`, { inputs: { email: casey.session.user.email } });
    expectStatus(started, 202);
    await page.addInitScript((s) => localStorage.setItem('lintelia.session', s), JSON.stringify(casey.session));
    await page.goto(web.url);
    const me = Api.as(casey.session);
    await expect.poll(async () => (await me.get('/me/requests')).body.filter((r: any) => r.status === 'open').length, { timeout: 20_000 }).toBe(1);
    await openRequests(page);
    const native = page.getByTestId('native-form');
    await expect(native).toBeVisible({ timeout: 20_000 });
    await expect(native).toContainText('Step 1 of 2');
    // Its rules, before anything is sent.
    await page.getByTestId('form-employer').fill('Ab');
    await page.getByTestId('form-next').click();
    await expect(native).toContainText('At least 3 characters');
    await expect(native).toContainText('Required');
    await page.getByTestId('form-employer').fill('Sunrise Motors');
    await page.getByTestId('choice-kind-permanent').click();
    await page.getByLabel('Since').fill('2020-05-04');
    await page.getByTestId('form-next').click();
    await expect(native).toContainText('Before taxes');
    await page.getByTestId('form-income').fill('50');
    await page.getByTestId('form-extras-rent').click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('file-form.payslip').click();
    await (await chooser).setFiles({ name: 'payslip.pdf', mimeType: 'application/pdf', buffer: await pdfBytes('Payslip') });
    await expect(native).toContainText(/payslip\.pdf/, { timeout: 30_000 });
    await expect(native).toContainText('Checked', { timeout: 40_000 });
    await page.getByTestId('form-true').click();
    await page.getByTestId('form-next').click();
    await expect(native).toContainText('At least 100');
    await page.getByTestId('form-income').fill('4200');
    await page.getByTestId('form-next').click();
    const kase = await waitForCase(inst.bank.adminApi, started.body.caseId, (c) => c.status === 'completed', 30_000);
    const answers = kase.tasks.find((x: any) => x.kind === 'form');
    expect(answers.status).toBe('completed');
    expect(kase.files).toMatchObject([{ name: 'payslip.pdf', itemKey: 'form.payslip', scan: 'clean' }]);
    await expect(page.getByTestId('native-form')).toHaveCount(0, { timeout: 20_000 });
    // Past the app, the API says the same.
    const again = await inst.bank.adminApi.post(`/workflows/${workflowId}/executions`, { inputs: { email: casey.session.user.email } });
    let request: any;
    await expect.poll(async () => { request = (await me.get('/me/requests')).body.find((r: any) => r.status === 'open'); return !!request; }, { timeout: 20_000 }).toBe(true);
    const refused = await me.post(`/me/requests/${request.id}/respond`, { response: { form: { employer: 'Sunrise', kind: 'other', since: '2030-01-01', income: 'lots', true: false, payslip: ['not-a-file'] } } });
    expectStatus(refused, 422);
    expect(refused.body.fields).toEqual({ kind: 'Choose from the list', since: 'Not after 2026-01-01', income: 'Enter a number', true: 'Please confirm to continue' });
    expect(again.status).toBe(202);
  });

  test('a notification on the phone says that there is something, never what; it opens what it is about, and stops when signing out', { tag: '@APP-16' }, async ({ page }) => {
    test.setTimeout(180_000);
    const designer = Api.as(inst.members.designer);
    const ask = await publishWorkflow(designer, JSON.stringify({
      schemaVersion: '1', name: `Ask ${Date.now()}`, description: 'e2e', version: 1, triggers: [], inputs: [{ id: 'email', name: 'email', type: 'string', required: true }],
      steps: [
        { id: 'start', name: 'Start', type: 'start', events: [{ name: 'finished', outputs: [], next: ['ask'] }] },
        { id: 'ask', name: 'Ask', type: 'client.request', config: { title: 'Confirm your new salary of 5,400', items: [{ key: 'answer', label: 'Answer', type: 'text' }] }, events: [{ name: 'completed', outputs: [], next: ['tell'] }, { name: 'expired', outputs: [], next: [] }] },
        { id: 'tell', name: 'Tell', type: 'client.notify', config: { title: 'Limit raised to 9,000', body: 'Enjoy' }, events: [{ name: 'done', outputs: [], next: ['end'] }] },
        { id: 'end', name: 'Done', type: 'case.decision', config: { status: 'completed', notifyApplicant: false }, events: [] },
      ],
    }));
    const casey = await bankingCustomer(inst.bank, system, { name: 'Polly Push' });
    const me = Api.as(casey.session);
    await page.addInitScript((s) => { if (!localStorage.getItem('lintelia.test')) { localStorage.setItem('lintelia.session', s); localStorage.setItem('lintelia.test', '1'); } }, JSON.stringify(casey.session));
    await page.goto(web.url);
    await openRequests(page);
    // Asked where it makes sense, with what it is for.
    await expect(page.getByTestId('push-offer')).toContainText('never shows your details', { timeout: 20_000 });
    const registered = page.waitForResponse((r) => r.url().endsWith('/me/app/devices') && r.request().method() === 'POST');
    await page.getByTestId('push-enable').click();
    expect((await registered).status()).toBe(201);
    await expect(page.getByTestId('push-offer')).toHaveCount(0);
    // The token is kept sealed.
    await withOwnerDb(async (owner: postgres.Sql) => {
      const rows = await owner`select token, platform, status from client_devices where tenant_id = ${inst.bank.tenant.id}`;
      expect(rows).toMatchObject([{ platform: 'web', status: 'active' }]);
      expect(rows[0].token).toMatch(/^enc:v1:/);
    });
    const token = await page.evaluate(() => localStorage.getItem('lintelia.push'));
    const mine = async () => (await fakeRecords<any[]>('expoPush', '/messages')).filter((m) => m.to === token);

    const started = await inst.bank.adminApi.post(`/workflows/${ask}/executions`, { inputs: { email: casey.session.user.email } });
    expectStatus(started, 202);
    await expect(page.getByTestId('push-banner')).toContainText('There is something for you to do.', { timeout: 30_000 });
    expect(await mine()).toMatchObject([{ title: inst.bank.tenant.name, body: 'There is something for you to do.', data: { kind: 'request' } }]);
    // Nothing of what it is about went through Apple, Google or Expo.
    expect(JSON.stringify(await mine())).not.toMatch(/salary|5,400|Polly/);
    await page.getByTestId('push-banner').click();
    await expect(page.getByTestId('client-request')).toContainText('Confirm your new salary of 5,400', { timeout: 20_000 });
    await page.getByLabel('Your answer').fill('Yes');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByTestId('push-banner')).toContainText('You have a new message.', { timeout: 30_000 });
    expect(await mine()).toHaveLength(2);

    // The app removed from the phone: it is not told any more.
    await controlFake('expoPush', '/uninstall', { token });
    expectStatus(await inst.bank.adminApi.post(`/workflows/${ask}/executions`, { inputs: { email: casey.session.user.email } }), 202);
    await expect.poll(() => withOwnerDb(async (owner: postgres.Sql) => (await owner`select status from client_devices where tenant_id = ${inst.bank.tenant.id}`)[0]?.status), { timeout: 30_000 }).toBe('revoked');
    // Somebody else's token, or no token at all.
    expectStatus(await me.post('/me/app/devices', { token: 'nope', platform: 'ios' }), 400);
    expectStatus(await Api.as(inst.members.designer).post('/me/app/devices', { token, platform: 'ios' }), 403);
    // Signing out forgets the phone.
    expectStatus(await me.post('/me/app/devices', { token, platform: 'web' }), 201);
    await page.goto(web.url);
    await page.getByTestId('tab-more').click();
    const forgotten = page.waitForResponse((r) => r.url().endsWith('/me/app/devices') && r.request().method() === 'DELETE');
    await page.getByTestId('more-sign-out').click();
    expect((await forgotten).status()).toBe(204);
    await withOwnerDb(async (owner: postgres.Sql) => { expect(await owner`select 1 from client_devices where tenant_id = ${inst.bank.tenant.id}`).toHaveLength(0); });
  });
});

/** The list of what the institution waits for: from the home's callout, or the bell. */
async function openRequests(page: Page) {
  const link = page.getByTestId('open-requests').first();
  await link.waitFor({ timeout: 30_000 });
  await link.click();
  await expect(page.getByText('Waiting for you').filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
}
