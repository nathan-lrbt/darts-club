import { randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { bo, fill } from '../src/lib/text';
import { createUser, deleteUser, signInFully, sql, type TestUser } from './helpers';

// Task 10.4: staff take a phone booking, see a player's booking arrive live, and
// block a lane over it, cancelling it. Runs on two lanes of its own, on a day far
// ahead, and removes everything afterwards.
const c = bo.calendar;
let staff: TestUser | undefined;
let player: TestUser | undefined;
let lanes: string[] = [];

test.afterEach(async () => {
  try {
    if (lanes.length) {
      const ids = lanes.map((id) => `'${id}'`).join(',');
      sql(`begin;
           delete from public.bookings where resource_id in (${ids});
           delete from public.resource_blocks where resource_id in (${ids});
           delete from public.resources where id in (${ids});
           commit;`);
    }
  } finally {
    await deleteUser(staff);
    await deleteUser(player);
    staff = player = undefined;
    lanes = [];
  }
});

/** A Geneva wall-clock time on the test day, as SQL. */
const at = (day: string, time: string) =>
  `('${day} ${time}'::timestamp at time zone 'Europe/Zurich')`;

test('staff book for a caller and block a lane over a booking, which is cancelled', async ({
  page,
}) => {
  const tag = randomUUID().slice(0, 6);
  lanes = sql(
    `insert into public.resources (name, type, min_capacity, max_capacity, display_order)
     values ('E2E-A-${tag}', 'traditional_lane', 1, 8, 900), ('E2E-B-${tag}', 'traditional_lane', 1, 8, 901)
     returning id`,
  )
    .split('\n')
    .filter((line) => /^[0-9a-f-]{36}$/.test(line));
  const [laneA, laneB] = lanes as [string, string];
  const day = sql(`select (current_date + 200)::text`);
  staff = await createUser('staff', true);
  player = await createUser('player', false);

  await signInFully(page, staff);
  await page.getByRole('navigation').getByRole('link', { name: bo.nav.calendar }).click();
  await expect(page.getByRole('heading', { name: c.title, level: 1 })).toBeVisible();
  await page.goto(`/calendar?view=day&day=${day}`);
  await expect(page.getByRole('columnheader', { name: `E2E-A-${tag}` })).toBeVisible();
  // The Realtime channel can take a few seconds to join when the machine is busy.
  await expect(page.getByText(c.live)).toBeVisible({ timeout: 15_000 });

  // A phone booking under a guest name, on lane B.
  const book = page.getByRole('form', { name: c.newBooking });
  await book.getByLabel(c.resource).selectOption({ label: `E2E-B-${tag}` });
  await book.getByLabel(c.start).fill('18:00');
  await book.getByLabel(c.minutes).fill('60');
  await book.getByLabel(c.partySize).fill('3');
  await book.getByLabel(c.guestName).fill(`Appel ${tag}`);
  await book.getByLabel(c.guestPhone).fill('+41 22 000 00 00');
  await book.getByRole('button', { name: c.book }).click();
  await expect(book.getByRole('status')).toHaveText(c.done.booked);
  await expect(page.getByText(`Appel ${tag}`)).toBeVisible();
  expect(
    sql(`select concat_ws('|', guest_name, guest_phone, player_id is null, created_by, status)
         from public.bookings where resource_id = '${laneB}'`),
  ).toBe(`Appel ${tag}|+41 22 000 00 00|t|${staff.id}|confirmed`);

  // A player's booking made elsewhere appears without reloading (Realtime signal).
  sql(`insert into public.bookings (resource_id, player_id, period, party_size)
       values ('${laneA}', '${player.id}', tstzrange(${at(day, '19:00')}, ${at(day, '20:30')}), 4)`);
  await expect(page.getByText('E2E player')).toBeVisible({ timeout: 10_000 });

  // Mark the caller arrived.
  const call = page.locator('li', { hasText: `Appel ${tag}` });
  await call.getByRole('button', { name: c.markArrived }).click();
  await expect(call.getByText(c.status.arrived)).toBeVisible();

  // Block lane A for a private event over the player's booking: listed first, then cancelled.
  const block = page.getByRole('form', { name: c.newBlock });
  await block.getByLabel(`E2E-A-${tag}`).check();
  await block.getByLabel(c.from).fill('18:30');
  await block.getByLabel(c.to).fill('23:00');
  await block.getByLabel(c.reason).selectOption(c.reasons.private_event);
  await block.getByRole('button', { name: c.blockSubmit }).click();
  await expect(block.getByRole('alert')).toHaveText(fill(c.overlaps, { count: '1' }));
  expect(sql(`select count(*) from public.resource_blocks where resource_id = '${laneA}'`)).toBe(
    '0',
  );
  await block.getByRole('button', { name: c.confirmBlock }).click();
  await expect(block.getByRole('status')).toHaveText(fill(c.done.blockedCancelled, { count: '1' }));
  await expect(page.getByText(fill(c.blocked, { from: '18:30', to: '23:00' }))).toBeVisible();
  await expect(page.getByText('E2E player')).toHaveCount(0);
  expect(
    sql(
      `select concat_ws('|', status, cancelled_by) from public.bookings where resource_id = '${laneA}'`,
    ),
  ).toBe('cancelled|club');

  // The week view shows the same day.
  await page.getByRole('link', { name: c.week }).click();
  await expect(page.getByText(`Appel ${tag}`)).toBeVisible();
});
