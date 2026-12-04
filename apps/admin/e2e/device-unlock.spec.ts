import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { bo, fill } from '../src/lib/text';
import { createUser, deleteUser, playerToken, sql, type TestUser } from './helpers';

// Task 4.10 (first part): a staff member unlocks a tablet with their PIN, scans a player
// and sees a read-only card credited to them and the tablet; after 60 seconds without
// activity the tablet hides the card and locks again.
let staff: TestUser | undefined;
let player: TestUser | undefined;
let name = '';
test.afterEach(async () => {
  await deleteUser(staff);
  await deleteUser(player);
  staff = player = undefined;
  if (name) sql(`delete from public.staff_devices where name = '${name}'`);
});

test('a staff member unlocks a tablet with their PIN; it locks itself when idle', async ({
  page,
  context,
}) => {
  staff = await createUser('staff', true);
  player = await createUser('player', false);
  sql(
    `insert into public.staff_pins (user_id, pin_hash) values ('${staff.id}', extensions.crypt('482915', extensions.gen_salt('bf', 4)))`,
  );
  // A tablet waiting to be paired, as an admin would add it (task 4.9).
  name = `e2e-tablet-${randomUUID().slice(0, 8)}`;
  const code = randomBytes(32).toString('hex');
  const hash = createHash('sha256').update(code).digest('hex');
  const device = sql(
    `insert into public.staff_devices (name, pairing_hash, pairing_expires_at) values ('${name}', '${hash}', now() + interval '15 minutes') returning id`,
  )
    .split('\n')
    .find((line) => /^[0-9a-f-]{36}$/.test(line))!;

  await context.grantPermissions(['camera']);
  await page.addInitScript((token: string) => {
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class {
      static async getSupportedFormats() {
        return ['qr_code'];
      }
      async detect() {
        return [{ rawValue: token }];
      }
    };
  }, playerToken(player));
  await page.clock.install();
  await page.goto(`/device/pair#code=${code}`);

  // Locked: pick a name, then the PIN.
  await expect(page.getByRole('heading', { name: bo.device.locked })).toBeVisible();
  await page.getByRole('button', { name: 'E2E s.' }).click();
  const pinForm = page.getByRole('form', { name: fill(bo.device.pinFor, { name: 'E2E s.' }) });
  await pinForm.getByLabel(fill(bo.device.pinFor, { name: 'E2E s.' })).fill('000001');
  await pinForm.getByRole('button', { name: bo.device.unlock }).click();
  await expect(pinForm.getByRole('alert')).toHaveText(bo.device.pinWrong);
  await pinForm.getByLabel(fill(bo.device.pinFor, { name: 'E2E s.' })).fill('482915');
  await pinForm.getByRole('button', { name: bo.device.unlock }).click();
  await expect(page.getByText(fill(bo.device.unlockedAs, { name: 'E2E s.' }))).toBeVisible();

  // Scan a player: a read-only card, credited to the staff member and the tablet.
  await page.getByRole('link', { name: bo.device.scan }).click();
  await expect(page).toHaveURL(/\/device\/scan$/);
  const card = page.getByRole('article', { name: /E2E/ });
  await expect(card).toContainText('E2E player');
  await expect(card.getByRole('button')).toHaveCount(0);
  await expect(page.getByText(bo.device.readOnly)).toBeVisible();
  expect(
    sql(
      `select count(*) from audit.entries where event = 'player.card_view' and actor_id = '${staff.id}' and device_id = '${device}' and target = '${player.id}'`,
    ),
  ).toBe('1');

  // 60 seconds without a touch: the card disappears and the tablet locks.
  await page.clock.fastForward(61_000);
  await expect(page).toHaveURL(/\/device$/);
  await expect(page.getByRole('heading', { name: bo.device.locked })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  // The server forgot who unlocked it.
  await page.goto('/device/scan');
  await expect(page).toHaveURL(/\/device$/);
  await expect(page.getByRole('heading', { name: bo.device.locked })).toBeVisible();
});
