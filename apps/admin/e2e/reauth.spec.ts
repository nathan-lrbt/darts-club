import { expect, test } from './fixtures';
import { bo } from '../src/lib/text';
import {
  ageSignIns,
  createUser,
  deleteUser,
  enterCode,
  PASSWORD,
  signInFully,
  sql,
  totp,
  type TestUser,
} from './helpers';

// Task 4.6 and the backup authenticator (4.5): confirm identity, then add a backup app.
let user: TestUser | undefined;
test.afterEach(async () => {
  await deleteUser(user);
  user = undefined;
});

test('adding a backup authenticator needs password and code again', async ({ page }) => {
  user = await createUser('staff', true);
  await signInFully(page, user);
  // A fresh sign-in counts as re-authenticated: let the 5 minutes pass.
  ageSignIns(user);
  await page.getByRole('navigation').getByRole('link', { name: bo.nav.security }).click();
  await expect(page.getByText(bo.security.needReauth)).toBeVisible();
  await expect(page.getByRole('button', { name: bo.security.addBackup })).toHaveCount(0);

  await page.getByRole('link', { name: bo.security.confirm }).first().click();
  await expect(page).toHaveURL(/\/reauth\?next=%2Fsecurity|\/reauth\?next=\/security/);
  await page.getByLabel(bo.signIn.password).filter({ visible: true }).fill('wrong-password');
  await page.getByLabel(bo.mfa.code).filter({ visible: true }).fill(totp(user.secret!));
  await page.getByRole('button', { name: bo.reauth.submit }).filter({ visible: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(bo.reauth.invalidPassword);

  await page.getByLabel(bo.signIn.password).filter({ visible: true }).fill(PASSWORD);
  await page.getByLabel(bo.mfa.code).filter({ visible: true }).fill(totp(user.secret!));
  await page.getByRole('button', { name: bo.reauth.submit }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/security$/);

  await page.getByRole('button', { name: bo.security.addBackup }).click();
  const backupSecret = (await page.locator('code').textContent())!.trim();
  await enterCode(page, totp(backupSecret));
  await expect(page.getByRole('status')).toHaveText(bo.security.added);
  await expect(page.getByRole('listitem')).toHaveCount(2);

  // With two apps, one can be removed (still within the 5 minutes).
  await page.getByRole('button', { name: bo.security.remove }).first().click();
  await expect(page.getByRole('status')).toHaveText(bo.security.removed);

  // The PIN for bar tablets (task 4.8): a trivial one is refused, then one is saved.
  const pin = page.getByRole('form', { name: bo.security.pinTitle });
  await expect(page.getByText(bo.security.pinNone)).toBeVisible();
  await pin.getByLabel(bo.security.pinNew).fill('123456');
  await pin.getByLabel(bo.security.pinConfirm).fill('123456');
  await pin.getByRole('button', { name: bo.security.pinSave }).click();
  await expect(pin.getByRole('alert')).toHaveText(bo.security.pinErrors.trivial_pin);
  await pin.getByLabel(bo.security.pinNew).fill('482915');
  await pin.getByLabel(bo.security.pinConfirm).fill('482915');
  await pin.getByRole('button', { name: bo.security.pinSave }).click();
  await expect(pin.getByRole('status')).toHaveText(bo.security.pinSaved);
  await expect(page.getByText(/Code défini le/)).toBeVisible();
  expect(
    sql(`select pin_hash like '$2a$12$%' from public.staff_pins where user_id = '${user.id}'`),
  ).toBe('t');
});
