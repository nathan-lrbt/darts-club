import { expect, test } from '@playwright/test';
import { bo } from '../src/lib/text';
import { createUser, deleteUser, signIn, signInFully, type TestUser } from './helpers';

// Task 15.1: role-based navigation; admin pages need the admin role.
let user: TestUser | undefined;
test.afterEach(async () => {
  await deleteUser(user);
  user = undefined;
});

test('a player account is refused', async ({ page }) => {
  user = await createUser('player', false);
  await signIn(page, user);
  await expect(page).toHaveURL(/\/no-access$/);
  await expect(page.getByText(bo.noAccess.player)).toBeVisible();
  await page.goto('/scan');
  await expect(page).toHaveURL(/\/no-access$/);
});

test('staff see staff pages and cannot open the settings', async ({ page }) => {
  user = await createUser('staff', true);
  await signInFully(page, user);
  const nav = page.getByRole('navigation');
  await expect(nav.getByRole('link', { name: bo.nav.scan })).toBeVisible();
  await expect(nav.getByRole('link', { name: bo.nav.settings })).toHaveCount(0);
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: bo.nav.home })).toBeVisible();
});

test('admins see and open the admin pages', async ({ page }) => {
  user = await createUser('admin', true);
  await signInFully(page, user);
  await page.getByRole('navigation').getByRole('link', { name: bo.nav.settings }).click();
  await expect(page.getByRole('heading', { level: 1, name: bo.nav.settings })).toBeVisible();
});
