import { randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { bo } from '../src/lib/text';
import { createUser, deleteUser, signInFully, sql, type TestUser } from './helpers';

// Task 5.4: an admin edits a parameter (audited), a closure date and a table. The test
// runs on the local stack and puts every value back afterwards.
const c = bo.config;
const KEY = 'booking.horizon_days';
let admin: TestUser | undefined;
let original = '';
let table = '';
let day = '';

test.afterEach(async () => {
  await deleteUser(admin);
  admin = undefined;
  if (original) sql(`update public.settings set value = '${original}' where key = '${KEY}'`);
  if (table) sql(`delete from public.resources where name = '${table}'`);
  if (day) sql(`delete from public.opening_exceptions where day = '${day}'`);
  original = table = day = '';
});

test('an admin edits a parameter, a closure date and a table', async ({ page }) => {
  admin = await createUser('admin', true);
  original = sql(`select value::text from public.settings where key = '${KEY}'`);
  const next = String(Number(original) === 365 ? 364 : Number(original) + 1);
  // A free date about seven months ahead, at the same weekday as today.
  day = sql(`select (current_date + 210)::text`);
  expect(sql(`select count(*) from public.opening_exceptions where day = '${day}'`)).toBe('0');

  await signInFully(page, admin);
  await page.getByRole('navigation').getByRole('link', { name: bo.nav.settings }).click();
  const tabs = page.getByRole('navigation', { name: bo.nav.settings });
  await expect(tabs.getByRole('link', { name: c.tabs.settings, exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );

  // A parameter: refused out of range, then saved and audited under the admin.
  const horizon = page.getByRole('form', { name: c.params.booking.horizon_days });
  await horizon.getByRole('textbox').fill('-3');
  await horizon.getByRole('button', { name: c.save }).click();
  await expect(horizon.getByRole('alert')).toContainText('entre 1 et 365');
  await horizon.getByRole('textbox').fill(next);
  await horizon.getByRole('button', { name: c.save }).click();
  await expect(horizon.getByRole('status')).toHaveText(c.saved);
  expect(sql(`select value::text from public.settings where key = '${KEY}'`)).toBe(next);
  expect(
    sql(`select concat_ws('|', before ->> 'value', after ->> 'value') from audit.entries
         where event = 'settings.update' and target = 'settings:${KEY}' and actor_id = '${admin.id}'`),
  ).toBe(`${original}|${next}`);

  // A closure date, then removed.
  await page.getByRole('link', { name: c.tabs.hours }).click();
  const add = page.getByRole('form', { name: c.addException });
  await add.getByLabel(c.day, { exact: true }).fill(day);
  await add.getByLabel(c.noteFr).fill('Fermeture e2e');
  await add.getByRole('button', { name: c.addException }).click();
  await expect(add.getByRole('status')).toHaveText(c.saved);
  const item = page.getByRole('listitem', { name: day });
  await expect(item).toContainText('Fermeture e2e');
  await item.getByRole('button', { name: c.remove }).click();
  await expect(page.getByRole('listitem', { name: day })).toHaveCount(0);

  // A new table, then deactivated.
  table = `e2e-${randomUUID().slice(0, 8)}`;
  await page.getByRole('link', { name: c.tabs.resources }).click();
  const create = page.getByRole('form', { name: c.addResource });
  await create.getByLabel(c.resourceName).fill(table);
  await create.getByLabel(c.minCapacity).fill('1');
  await create.getByLabel(c.maxCapacity).fill('4');
  await create.getByRole('button', { name: c.add }).click();
  const row = page.getByRole('form', { name: table });
  await expect(row).toBeVisible();
  await row.getByRole('checkbox').uncheck();
  await row.getByRole('button', { name: c.save }).click();
  await expect(row.getByRole('status')).toHaveText(c.saved);
  expect(sql(`select active from public.resources where name = '${table}'`)).toBe('f');
});
