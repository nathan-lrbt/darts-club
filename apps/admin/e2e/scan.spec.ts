import { expect, test } from './fixtures';
import { bo } from '../src/lib/text';
import { createUser, deleteUser, playerToken, signInFully, type TestUser } from './helpers';

// Task 15.2: scan a player's personal QR code, then act from their card. The camera
// is Chromium's fake device; the code is injected through a stand-in BarcodeDetector
// that "reads" the player's current token.
let staff: TestUser | undefined;
let player: TestUser | undefined;
test.afterEach(async () => {
  await deleteUser(staff);
  await deleteUser(player);
  staff = player = undefined;
});

test('staff scan a player, redeem their voucher and validate an objective', async ({
  page,
  context,
}) => {
  staff = await createUser('staff', true);
  player = await createUser('player', false);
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

  await signInFully(page, staff);
  await expect(page).toHaveURL(/\/scan$/);
  const card = page.getByRole('article', { name: /E2E/ }).filter({ visible: true });
  await expect(card).toBeVisible();
  await expect(card).toContainText('E2E player');
  await expect(card).toContainText(bo.scan.card.notCheckedIn);

  // The Rookie level comes with a free soft drink.
  const drink = card.getByRole('listitem', { name: 'Boisson sans alcool offerte' });
  await drink.getByRole('button', { name: bo.scan.card.redeem }).click();
  await expect(page.getByRole('status').filter({ visible: true })).toHaveText(
    bo.scan.card.redeemed,
  );
  await expect(drink).toHaveCount(0);

  const training = card.getByRole('listitem', { name: 'Terminer un premier entraînement' });
  await training.getByRole('button', { name: bo.scan.card.validate }).click();
  await expect(page.getByRole('status').filter({ visible: true })).toHaveText(
    bo.scan.card.validated,
  );
  await expect(training).toHaveCount(0);
  await expect(card).toContainText(bo.scan.card.noObjectives);

  await page.getByRole('button', { name: bo.scan.again }).filter({ visible: true }).click();
  await expect(page.getByLabel(bo.scan.video).filter({ visible: true })).toBeVisible();
});

test('a code that is not a player code is refused', async ({ page, context }) => {
  staff = await createUser('staff', true);
  await context.grantPermissions(['camera']);
  await page.addInitScript(() => {
    let reads = 0;
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class {
      static async getSupportedFormats() {
        return ['qr_code'];
      }
      // One foreign code, then nothing (as if the camera saw no more codes).
      async detect() {
        return reads++ === 0 ? [{ rawValue: 'https://example.test/not-a-player' }] : [];
      }
    };
  });
  await signInFully(page, staff);
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(bo.scan.errors.invalid);
});
