import { expect, test } from '@playwright/test';
import { IDLE_COOKIE, IDLE_LIMIT_MS } from '../src/lib/auth/rules';
import { bo } from '../src/lib/text';
import {
  createUser,
  deleteUser,
  enterCode,
  signIn,
  signInFully,
  totp,
  wrongCode,
  type TestUser,
} from './helpers';

// Task 4.5: mandatory authenticator for staff, wrong codes refused, 12-hour idle limit.
let user: TestUser | undefined;
test.afterEach(async () => {
  await deleteUser(user);
  user = undefined;
});

test('signed-out visitors are sent to the sign-in page', async ({ page }) => {
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { level: 1, name: bo.signIn.title })).toBeVisible();
});

test('a wrong password is refused without saying which part was wrong', async ({ page }) => {
  user = await createUser('staff', true);
  await page.goto('/login');
  await page.getByLabel(bo.signIn.email).filter({ visible: true }).fill(user.email);
  await page.getByLabel(bo.signIn.password).filter({ visible: true }).fill('not-the-password');
  await page.getByRole('button', { name: bo.signIn.submit }).filter({ visible: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(bo.signIn.invalid);
});

test('staff without an authenticator must set one up first', async ({ page }) => {
  user = await createUser('staff', false);
  await signIn(page, user);
  await expect(page).toHaveURL(/\/mfa$/);
  // Back-office pages stay closed until the authenticator is set up.
  await page.goto('/');
  await expect(page).toHaveURL(/\/mfa$/);

  await page.getByRole('button', { name: bo.mfa.enrollStart }).click();
  const secret = (await page.locator('code').textContent())!.trim();
  await enterCode(page, totp(secret));
  await expect(page.getByRole('heading', { level: 1, name: bo.nav.home })).toBeVisible();
});

test('a wrong authenticator code is refused, the right one lets staff in', async ({ page }) => {
  user = await createUser('staff', true);
  await signIn(page, user);
  await expect(page).toHaveURL(/\/mfa$/);
  await enterCode(page, wrongCode(user.secret!));
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(bo.mfa.invalidCode);
  await page.goto('/');
  await expect(page).toHaveURL(/\/mfa$/);
  await enterCode(page, totp(user.secret!));
  await expect(page.getByRole('heading', { level: 1, name: bo.nav.home })).toBeVisible();
});

test('a session idle for 12 hours is signed out', async ({ page, context }) => {
  user = await createUser('staff', true);
  await signInFully(page, user);
  await context.addCookies([
    {
      name: IDLE_COOKIE,
      value: String(Date.now() - IDLE_LIMIT_MS - 60_000),
      url: page.url(),
      httpOnly: true,
    },
  ]);
  await page.goto('/scan');
  await expect(page).toHaveURL(/\/login\?reason=idle$/);
  await expect(page.getByText(bo.signIn.idle)).toBeVisible();
  // The Supabase session is gone too, not only the page.
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
});

test('signing out ends the session', async ({ page }) => {
  user = await createUser('staff', true);
  await signInFully(page, user);
  await page.getByRole('button', { name: bo.signOut }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
});
