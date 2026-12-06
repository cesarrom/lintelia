import { test, expect } from '../../support/test';
import { Api, expectForbidden, expectStatus } from '../../support/api';
import { deleteTenant } from '../../support/factories';
import { installBankingApp } from '../../support/client-app';
import { exportMobile, filesOf } from '../../support/mobile';
import { prepareInstitution, type Institution } from '../../support/scenario';

/** APP-13: the client app as a React Native project (that it compiles and works: `bun e2e:mobile`). */
let inst: Institution;
test.beforeAll(async () => { inst = await prepareInstitution({ members: { designer: 'flow_designer', auditor: 'auditor', analyst: 'reviewer' } }); });
test.afterAll(async () => { await deleteTenant(inst?.bank); });
const as = (member: 'designer' | 'auditor' | 'analyst') => ({ token: inst.members[member].token, tenant: inst.bank.key });

test.describe('APP-13 Export the mobile app', { tag: ['@flow-designer', '@APP-13'] }, () => {
  test('a published app becomes a project; who may; the same version, the same bytes', async () => {
    const designer = Api.as(inst.members.designer);
    expectStatus(await designer.get('/client-apps/current'), 200);
    const early = await exportMobile(as('designer'));
    expect(early.status).toBe(409);
    expect(early.json().error).toContain('Publish the client app first');
    await installBankingApp(designer);

    const first = await exportMobile(as('designer'));
    expect(first).toMatchObject({ status: 200, type: 'application/zip' });
    expect(first.name).toMatch(/-v1\.zip$/);
    const again = await exportMobile(as('designer'));
    expect(Buffer.from(again.bytes).equals(Buffer.from(first.bytes))).toBe(true);
    expect((await exportMobile(as('auditor'))).status).toBe(403);
    expectForbidden(await Api.as(inst.members.analyst).post('/client-apps/current/mobile/preview'));

    const files = filesOf(first.bytes);
    const text = (path: string) => new TextDecoder().decode(files.get(path)!);
    expect([...files.keys()]).toEqual(expect.arrayContaining(['package.json', 'app.json', 'eas.json', 'README.md', 'App.tsx', 'assets/icon.png', 'src/pages/Home.tsx', 'src/pages/Accounts.tsx', 'src/generated/definition.ts', '.github/workflows/mobile.yml']));
    expect(text('src/config.ts')).toContain(JSON.stringify(inst.bank.key));
    expect(text('src/pages/Home.tsx')).toContain('<Accounts scope={scope}');
    const manifest = JSON.parse(text('lintelia.json'));
    expect(manifest).toMatchObject({ version: 1, tenant: inst.bank.key, warnings: [] });
    expect(manifest.pages).toHaveLength(9);
    // Nothing a client could not already see.
    const all = [...files].filter(([p]) => !p.endsWith('.png')).map(([, b]) => new TextDecoder().decode(b)).join('\n');
    const definition = (await designer.get('/client-apps/current')).body.draft;
    for (const journey of Object.values(definition.journeys) as any[]) expect(all).not.toContain(journey.workflowId);
    expect(all).not.toContain(inst.bank.tenant.id);
    const audit = await inst.bank.adminApi.get('/audit?action=client_app.mobile_exported');
    expect(audit.body[0].details).toMatchObject({ version: 1 });
  });

  test('names and identifiers: checked, kept with the app, and used', async () => {
    const designer = Api.as(inst.members.designer);
    for (const mobile of [{ iosBundleId: 'not an id' }, { androidPackage: 'Com.Upper' }, { appName: 'x' }, { scheme: 'My Scheme' }]) expectStatus(await designer.post('/client-apps/current/mobile/preview', { mobile }), 422);
    expectStatus(await designer.post('/client-apps/current/mobile/preview', { apiUrl: 'javascript:alert(1)' }), 400);
    const current = (await designer.get('/client-apps/current')).body;
    expectStatus(await designer.put('/client-apps/current/draft', { definition: { ...current.draft, mobile: { appName: 'My Pocket Bank', iosBundleId: 'com.pocket.bank', androidPackage: 'com.pocket.bank' } } }), 200);
    const published = await designer.post('/client-apps/current/publish');
    expectStatus(published, 200);
    const zip = await exportMobile(as('designer'), { apiUrl: 'https://api.pocket.example' });
    expect(zip.name).toBe('my-pocket-bank-v2.zip');
    const files = filesOf(zip.bytes);
    const { expo } = JSON.parse(new TextDecoder().decode(files.get('app.json')!));
    expect(expo).toMatchObject({ name: 'My Pocket Bank', version: '1.0.2', ios: { bundleIdentifier: 'com.pocket.bank', buildNumber: '2' }, android: { package: 'com.pocket.bank', versionCode: 2 } });
    expect(new TextDecoder().decode(files.get('src/config.ts')!)).toContain('"https://api.pocket.example"');
    // An earlier version can be exported too.
    expect((await exportMobile(as('designer'), { version: 1 })).name).toMatch(/-v1\.zip$/);
  });
});
