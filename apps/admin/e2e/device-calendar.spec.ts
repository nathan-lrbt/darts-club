import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { bo, fill } from '../src/lib/text';
import { createUser, deleteUser, sql, type TestUser } from './helpers';

// Task 4.10 (third part): the staff calendar on a tablet. A wrong PIN changes nothing;
// with the right one, a phone booking and its arrival are credited to the staff member
// and the tablet. Runs on a lane of its own, on a day far ahead.
const c = bo.calendar;
let staff: TestUser | undefined;
let lane = '';
let name = '';

test.afterEach(async () => {
  try {
    if (lane) {
      sql(`begin;
           delete from public.bookings where resource_id = '${lane}';
           delete from public.resources where id = '${lane}';
           commit;`);
    }
    if (name) sql(`delete from public.staff_devices where name = '${name}'`);
  } finally {
    await deleteUser(staff);
    staff = undefined;
    lane = name = '';
  }
});

test('on a tablet, staff book and mark an arrival, each with their PIN', async ({ page }) => {
  const tag = randomUUID().slice(0, 6);
  lane = sql(
    `insert into public.resources (name, type, min_capacity, max_capacity, display_order)
     values ('E2E-T-${tag}', 'traditional_lane', 1, 8, 900) returning id`,
  )
    .split('\n')
    .find((line) => /^[0-9a-f-]{36}$/.test(line))!;
  const day = sql(`select (current_date + 201)::text`);
  staff = await createUser('staff', true);
  sql(
    `insert into public.staff_pins (user_id, pin_hash) values ('${staff.id}', extensions.crypt('482915', extensions.gen_salt('bf', 4)))`,
  );
  name = `e2e-tablet-${tag}`;
  const code = randomBytes(32).toString('hex');
  const hash = createHash('sha256').update(code).digest('hex');
  const device = sql(
    `insert into public.staff_devices (name, pairing_hash, pairing_expires_at) values ('${name}', '${hash}', now() + interval '15 minutes') returning id`,
  )
    .split('\n')
    .find((line) => /^[0-9a-f-]{36}$/.test(line))!;

  // Pair, then unlock with the PIN.
  await page.goto(`/device/pair#code=${code}`);
  await page.getByRole('button', { name: 'E2E s.' }).click();
  const unlock = page.getByRole('form', { name: fill(bo.device.pinFor, { name: 'E2E s.' }) });
  await unlock.getByLabel(fill(bo.device.pinFor, { name: 'E2E s.' })).fill('482915');
  await unlock.getByRole('button', { name: bo.device.unlock }).click();
  await page.getByRole('link', { name: c.title }).click();
  await expect(page).toHaveURL(/\/device\/calendar$/);
  await page.goto(`/device/calendar?view=day&day=${day}`);
  await expect(page.getByRole('columnheader', { name: `E2E-T-${tag}` })).toBeVisible();

  // A phone booking: a wrong PIN changes nothing, the right one books.
  const book = page.getByRole('form', { name: c.newBooking });
  await book.getByLabel(c.resource).selectOption({ label: `E2E-T-${tag}` });
  await book.getByLabel(c.start).fill('18:00');
  await book.getByLabel(c.minutes).fill('60');
  await book.getByLabel(c.partySize).fill('3');
  await book.getByLabel(c.guestName).fill(`Appel ${tag}`);
  await book.getByLabel(bo.device.confirmPin).fill('000002');
  await book.getByRole('button', { name: c.book }).click();
  await expect(book.getByRole('alert')).toHaveText(bo.device.pinWrong);
  expect(sql(`select count(*) from public.bookings where resource_id = '${lane}'`)).toBe('0');
  await book.getByLabel(bo.device.confirmPin).fill('482915');
  await book.getByRole('button', { name: c.book }).click();
  await expect(book.getByRole('status')).toHaveText(c.done.booked);
  await expect(page.getByText(`Appel ${tag}`)).toBeVisible();
  expect(
    sql(
      `select count(*) from public.bookings b join audit.entries e on e.target = b.id::text
       where b.resource_id = '${lane}' and b.created_by = '${staff.id}'
         and e.event = 'booking.staff_create' and e.actor_id = '${staff.id}' and e.device_id = '${device}'`,
    ),
  ).toBe('1');

  // Marking the arrival asks for the PIN too.
  const call = page.locator('li', { hasText: `Appel ${tag}` });
  await call.getByRole('button', { name: c.markArrived }).click();
  const arrived = call.getByRole('form', { name: c.markArrived });
  await arrived.getByLabel(bo.device.confirmPin).fill('482915');
  await arrived.getByRole('button', { name: bo.device.confirm }).click();
  await expect(call.getByText(c.status.arrived)).toBeVisible();
  expect(
    sql(
      `select count(*) from audit.entries where event = 'booking.status' and actor_id = '${staff.id}'
       and device_id = '${device}' and after ->> 'status' = 'arrived'`,
    ),
  ).toBe('1');
});
