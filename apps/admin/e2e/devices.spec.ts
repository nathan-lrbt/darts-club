import { randomUUID } from 'node:crypto';
import { resources } from '@dartclub/shared/i18n';
import { expect, test } from './fixtures';
import { bo } from '../src/lib/text';
import { createUser, deleteUser, signInFully, sql, type TestUser } from './helpers';

// Task 6.2: an admin adds a bar screen, the screen pairs from the link and shows the
// check-in code; once revoked, the screen asks to be paired again.
const display = resources.fr.translation.display;
let admin: TestUser | undefined;
let name = '';
test.afterEach(async () => {
  await deleteUser(admin);
  admin = undefined;
  if (name) sql(`delete from public.display_devices where name = '${name}'`);
});

test('an admin pairs a bar screen from a link, then revokes it', async ({ page, browser }) => {
  admin = await createUser('admin', true);
  name = `e2e-screen-${randomUUID().slice(0, 8)}`;
  await signInFully(page, admin);
  await page.getByRole('navigation').getByRole('link', { name: bo.nav.devices }).click();

  // A fresh sign-in counts as a recent confirmation of identity.
  await page.getByLabel(bo.devices.name).fill(name);
  await page.getByRole('button', { name: bo.devices.add }).click();
  const pairing = page.getByRole('region', { name: bo.devices.link });
  const link = (await pairing.getByRole('link').getAttribute('href'))!;
  expect(link).toMatch(/\/display\/checkin#key=[0-9a-f]{64}$/);
  await expect(page.getByRole('listitem', { name })).toContainText(bo.devices.neverSeen);

  // The bar screen: its own browser, never signed in.
  const screenContext = await browser.newContext();
  const screen = await screenContext.newPage();
  await screen.goto(link);
  await expect(screen.getByTestId('checkin-qr')).toHaveAttribute('data-token', /^dcv1\./);
  await expect(screen.getByText(display.scan)).toBeVisible();
  expect(new URL(screen.url()).hash).toBe('');

  await page.reload();
  await expect(page.getByRole('listitem', { name })).toContainText('vu le');
  await page
    .getByRole('listitem', { name })
    .getByRole('button', { name: bo.devices.revoke })
    .click();
  await expect(page.getByRole('status')).toHaveText(bo.devices.revoked);
  await expect(page.getByRole('listitem', { name })).toContainText('révoqué le');

  await screen.reload();
  await expect(screen.getByText(display.unregistered)).toBeVisible();
  await expect(screen.getByTestId('checkin-qr')).toHaveCount(0);
  await screenContext.close();
});
