import { createHash, createHmac, randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { bo } from '../src/lib/text';
import { createUser, deleteUser, signInFully, sql, type TestUser } from './helpers';

// Task 4.9: an admin pairs a staff tablet from a single-use link. The tablet holds only
// an HttpOnly cookie, never reaches admin pages, its calls must carry the server's
// signature (for the right staff member), and it is refused once revoked.
let admin: TestUser | undefined;
let staff: TestUser | undefined;
let name = '';
test.afterEach(async () => {
  await deleteUser(admin);
  await deleteUser(staff);
  admin = staff = undefined;
  if (name) sql(`delete from public.staff_devices where name = '${name}'`);
});

/** Calls device_session straight through the API, as a browser could try to. */
async function callDirectly(
  request: import('@playwright/test').APIRequestContext,
  secret: string,
  header?: string,
) {
  const res = await request.post(`${process.env.API_URL}/rest/v1/rpc/device_session`, {
    headers: {
      apikey: process.env.PUBLISHABLE_KEY!,
      'content-type': 'application/json',
      ...(header ? { 'x-dartclub-device': header } : {}),
    },
    data: { p_secret: secret },
  });
  return { ok: res.ok(), body: (await res.json()) as { message?: string; error?: string } };
}

const sign = (secret: string, staffId: string, key = process.env.STAFF_DEVICE_HMAC_KEY!) => {
  const time = Math.floor(Date.now() / 1000);
  const hash = createHash('sha256').update(secret).digest('hex');
  const mac = createHmac('sha256', key)
    .update(`v1|device_session|${hash}|${staffId}|${time}`)
    .digest('hex');
  return `v1.${time}.${mac}`;
};

test('an admin pairs a staff tablet, which stays out of admin pages until revoked', async ({
  page,
  browser,
  request,
}) => {
  admin = await createUser('admin', true);
  staff = await createUser('staff', true);
  sql(
    `insert into public.staff_pins (user_id, pin_hash) values ('${staff.id}', extensions.crypt('482915', extensions.gen_salt('bf', 4)))`,
  );
  name = `e2e-tablet-${randomUUID().slice(0, 8)}`;
  await signInFully(page, admin);
  await page.getByRole('navigation').getByRole('link', { name: bo.nav.devices }).click();

  // A fresh sign-in counts as a recent confirmation of identity.
  const tablets = page.getByRole('region', { name: bo.devices.staffTitle });
  await tablets.getByLabel(bo.devices.staffName).fill(name);
  await tablets.getByRole('button', { name: bo.devices.staffAdd }).click();
  const link = (await tablets
    .getByRole('region', { name: bo.devices.link })
    .getByRole('link')
    .getAttribute('href'))!;
  expect(link).toMatch(/\/device\/pair#code=[0-9a-f]{64}$/);
  await expect(tablets.getByRole('listitem', { name })).toContainText("en attente d'association");

  // The tablet: its own browser, never signed in.
  const tabletContext = await browser.newContext();
  const tablet = await tabletContext.newPage();
  await tablet.goto(link);
  await expect(tablet.getByRole('heading', { name: bo.device.locked })).toBeVisible();
  await expect(tablet.getByText(name)).toBeVisible();
  await expect(tablet.getByRole('list', { name: bo.device.pickName })).toContainText('E2E s.');
  expect(new URL(tablet.url()).pathname).toBe('/device');
  const cookie = (await tabletContext.cookies()).find((c) => c.name === 'dc_device')!;
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/device' });

  // The link works once.
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await other.goto(link);
  await expect(other.getByRole('main').getByRole('alert')).toHaveText(bo.device.pairingFailed);
  await otherContext.close();

  // Admin (and all back-office) pages are not available on the tablet.
  for (const path of ['/settings', '/devices', '/']) {
    await tablet.goto(path);
    await expect(tablet).toHaveURL(/\/login$/);
  }

  // Calls that do not come from the server, or name another staff member, are refused.
  const secret = cookie.value;
  for (const header of [
    undefined,
    sign(secret, '', 'not-the-key'),
    sign(secret, staff.id), // signed for a staff member, used for a call without one
  ]) {
    const res = await callDirectly(request, secret, header);
    expect(res.ok).toBe(false);
    expect(res.body.message).toBe('device_unauthorized');
  }
  expect((await callDirectly(request, secret, sign(secret, ''))).body).toMatchObject({
    device: { name },
  });

  // Revoked: the tablet is refused at once.
  await page.reload();
  const item = tablets.getByRole('listitem', { name });
  await expect(item).toContainText('associée le');
  await item.getByRole('button', { name: bo.devices.revoke }).click();
  await expect(page.getByRole('status')).toHaveText(bo.devices.staffRevoked);
  await expect(tablets.getByRole('listitem', { name })).toContainText('révoquée le');
  await tablet.goto('/device');
  await expect(tablet.getByRole('main').getByRole('alert')).toHaveText(bo.device.revoked);
  await expect(tablet.getByRole('heading', { name: bo.device.locked })).toHaveCount(0);
  expect(
    sql(
      `select count(*) from audit.entries where event = 'staff_device.refused' and after ->> 'reason' = 'device_revoked' and device_id = (select id from public.staff_devices where name = '${name}')`,
    ),
  ).not.toBe('0');
  await tabletContext.close();
});
