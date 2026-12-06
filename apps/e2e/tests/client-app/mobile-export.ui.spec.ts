import { readFileSync } from 'node:fs';
import { test, expect } from '../../support/test';
import { Api } from '../../support/api';
import { deleteTenant } from '../../support/factories';
import { installBankingApp } from '../../support/client-app';
import { filesOf } from '../../support/mobile';
import { prepareInstitution, type Institution } from '../../support/scenario';
import { openAsTenantUser } from '../../support/ui';

/** APP-13 in the studio: names and identifiers, what the project holds, the download. */
let inst: Institution;
test.beforeAll(async () => { inst = await prepareInstitution({ members: { designer: 'flow_designer' } }); });
test.afterAll(async () => { await deleteTenant(inst?.bank); });

test.describe('APP-13 Export the mobile app from the studio', { tag: ['@flow-designer', '@APP-13'] }, () => {
  test('first publish, then choose the identifiers and download the project', async ({ page }) => {
    test.setTimeout(90_000);
    await openAsTenantUser(page, inst.bank.key, inst.members.designer, '/app/experience');
    await page.getByTestId('open-mobile').click();
    await expect(page.getByTestId('mobile-dialog')).toContainText('Publish the client app first');
    await installBankingApp(Api.as(inst.members.designer));
    await page.reload();
    await page.getByTestId('open-mobile').click();
    await expect(page.getByTestId('mobile-preview')).toContainText('Version 1: 9 pages', { timeout: 15_000 });
    await page.getByLabel('iOS bundle identifier').fill('not an id');
    await expect(page.getByTestId('mobile-error')).toContainText('iosBundleId');
    await expect(page.getByTestId('mobile-download')).toBeDisabled();
    await page.getByLabel('iOS bundle identifier').fill('com.studio.bank');
    await page.getByLabel('Name under the icon').fill('Studio Bank');
    await expect(page.getByTestId('mobile-preview')).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('mobile-download').click()]);
    expect(download.suggestedFilename()).toBe('studio-bank-v1.zip');
    const files = filesOf(new Uint8Array(readFileSync((await download.path())!)));
    expect(JSON.parse(new TextDecoder().decode(files.get('app.json')!)).expo).toMatchObject({ name: 'Studio Bank', ios: { bundleIdentifier: 'com.studio.bank' } });
    // Kept with the app for the next export.
    await expect.poll(async () => (await Api.as(inst.members.designer).get('/client-apps/current')).body.draft.mobile?.iosBundleId, { timeout: 10_000 }).toBe('com.studio.bank');
  });
});
