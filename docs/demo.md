# Local demo and full test run

Everything below runs on your own computer against the local Supabase stack. Nothing
reaches real services: emails land in a local inbox (Mailpit) and the CAPTCHA is off.
Run commands from the repository root unless a step says otherwise.

## 1. Fresh start

```bash
git switch main && git pull
pnpm install
pnpm db:start          # local Supabase (the first start downloads images and takes a while)
pnpm db:reset          # applies every migration and the default catalog; wipes local data
```

| What                                                 | Where                                |
| ---------------------------------------------------- | ------------------------------------ |
| Inbox for every email (sign-up and new-device codes) | http://127.0.0.1:54324               |
| Supabase Studio (browse tables)                      | http://127.0.0.1:54323               |
| Back-office                                          | http://localhost:3000 (after step 3) |

The local keys are printed by `pnpm exec supabase status`. They only work against the
local stack.

## 2. Environment files (once)

Both files are ignored by git; never commit them.

- `apps/admin/.env.local`

  ```bash
  SUPABASE_URL=http://127.0.0.1:54321
  SUPABASE_PUBLISHABLE_KEY=<publishable key from `supabase status`>
  STAFF_DEVICE_HMAC_KEY=<staff tablet key, see below>
  ```

  The staff tablet key is created in the local database's Vault by the migrations. This
  copies it into the file without showing it (once, after `pnpm db:start`):

  ```bash
  echo "STAFF_DEVICE_HMAC_KEY=$(docker exec supabase_db_darts-club psql -U postgres -At -c "select decrypted_secret from vault.decrypted_secrets where name = 'staff_device_hmac_key'")" >> apps/admin/.env.local
  ```

- `apps/mobile/.env.local`

  ```bash
  EXPO_PUBLIC_SUPABASE_URL=http://<your computer's Wi-Fi address>:54321
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key from `supabase status`>
  ```

  A phone cannot reach `127.0.0.1` on your computer, hence the Wi-Fi address. The phone
  must be on the same Wi-Fi network.

## 3. Mobile app: create a player account

```bash
pnpm --filter @dartclub/mobile start
```

Scan the QR code with Expo Go, then:

1. Sign up (age 16 or older). The confirmation code arrives in the Mailpit inbox.
2. On a new device the app asks for a second email code, also in Mailpit.
3. Look around Home, Loyalty (levels and objectives), Wallet and My QR.

## 4. Back-office: make yourself admin

There is no screen for the first admin. Promote the account you just created
(replace the email address):

```bash
docker exec -i supabase_db_darts-club psql -U postgres -c \
"update public.profiles set role = 'admin' where id = (select id from auth.users where email = 'you@example.com');"
```

Then start the back-office:

```bash
pnpm --filter @dartclub/admin dev
```

Open http://localhost:3000 and try:

1. **Sign in.** The first time, set up an authenticator app from the QR code. The
   back-office then opens on the scan screen (see section 6).
2. **Wrong code.** One wrong code is refused; after 5 wrong codes in 15 minutes the form
   locks for 15 minutes.
3. **Navigation.** An admin sees Settings (parameters, lanes and tables, opening hours),
   Devices and Audit log (still a placeholder).
4. **Account security.** "Confirmer mon identité" asks for your password and a code;
   then add a backup authenticator app or remove one.
5. **Staff view.** Sign up a second account in the app and promote it with
   `role = 'staff'` to compare the menus.

## 5. Bar screen and check-in

Check-in only works while the club is open. To demo at any hour, open the club all day
today: as admin, go to **Paramètres** > **Horaires**. Under **Fermetures et horaires
spéciaux**, pick today's date, untick **Fermé toute la journée**, enter 00:00 – 23:59
and click **Ajouter la date**. Remove the date afterwards with **Retirer**.

1. Pair the bar screen. As admin, open **Appareils** (Devices), confirm your identity if
   asked, give the screen a name and click **Ajouter un écran**. Then open the pairing
   link on the screen, ideally a second monitor or a tablet. You can also scan the QR
   code with the tablet's camera, or paste the key on the screen's page. The link, code
   and key are shown only once. **Révoquer** (Revoke) unpairs a screen.

   The link uses the address you opened the back-office with. For a tablet, open the
   back-office at the laptop's Wi-Fi address (the one in `.env.local`), and make sure
   `ADMIN_DEV_ORIGINS` in `apps/admin/.env.local` holds that same address, then restart
   `pnpm dev`. In development, Next refuses to run the page for any other address.

2. In the app, scan the screen's QR code to check in.
3. The visit counts toward the loyalty objectives: progress moves and the level-up
   animation plays when a level is complete.

**Witness flow:** needs two player accounts, both checked in. Player A asks for a
witness on a witnessed objective; player B scans A's QR code in the app.

## 6. Scan a player (staff)

Browsers only open the camera on `https://` pages or on `localhost`, so scan with the
computer running the back-office (its webcam), not with a phone on the Wi-Fi address.

1. Sign in to http://localhost:3000 as staff or admin: the scan screen opens and asks
   for the camera.
2. In the app, open **My QR code** and show it to the webcam. The code changes every
   2 minutes; if an action says it has expired, show the new one.
3. The player card shows the player, today's check-in, their vouchers, the objectives
   staff validate and pending witness requests. Try:
   - **Record the arrival** (manual check-in, needs the club open, see section 5);
   - **Use** on the Rookie free soft drink (vouchers for alcohol respect the age);
   - **Validate** "Complete a first training session", or **+1** on a counter.
4. **Scan another player** starts over.

## 7. Bookings

The weekly opening hours set the bookable times (**Paramètres** > **Horaires**, as in section 5): the app offers
starts every 30 minutes that end before closing, from 1 hour ahead to 30 days ahead.

1. In the app, open **Réserver**: choose the type, day, number of people and duration,
   then a time and, if you like, a lane. **Réserver** confirms with the indicative
   price, paid on site.
2. In the back-office, open **Calendrier** and keep it open: the booking appears
   within a second, without reloading.
3. In the app, **Mes réservations** lists it; **Modifier** moves it, **Annuler la
   réservation** cancels it (less than 2 hours before the start, it warns that it is a
   late cancellation). The calendar follows.
4. In **Calendrier** (day view), staff can:
   - take a phone booking under a guest name, or for a member by nickname or name;
   - mark a booking arrived, or a no-show 15 minutes after its start;
   - block lanes for an event: if bookings overlap, they are listed first, and
     **Bloquer et annuler ces réservations** cancels them (players see "Annulée par le
     club").
5. Checking in at the bar screen marks a booking starting within 30 minutes arrived, and
   the player card (section 6) lists the player's bookings of the day.

## 8. Staff tablet

A staff tablet (for example the one at the bar) works without anyone signing in on it.
Staff unlock it with their personal PIN.

1. Each staff member sets their PIN: **Sécurité du compte** > **Code PIN (tablettes du bar)**
   (after confirming their identity).
2. As an admin, on **Appareils** > **Tablettes du personnel**, add a tablet. You get a
   single-use link and QR code, valid 15 minutes.
3. On the tablet, scan the QR code with the camera or open the link. In development, open
   the back-office at your computer's Wi-Fi address (see section 5), so the link works from
   the tablet. The tablet shows "Tablette verrouillée" and the names of staff who have a PIN.
4. Tap your name and enter your PIN. Five wrong PINs lock that PIN for 15 minutes.
5. **Scanner un joueur** opens the camera; scanning a player's code shows their card. Each
   action (check-in, redeem a voucher, validate an objective, add to a counter) asks for
   your PIN again. The audit log credits the view and each action to you and the tablet.
6. **Calendrier** shows the staff calendar (day and week, updated live). Booking, marking
   an arrival or a no-show, cancelling and blocking lanes each ask for your PIN, and are
   credited to you and the tablet. After a wrong PIN, the booking form keeps what you typed.
7. After 60 seconds without a touch, the screen hides its data and the tablet locks again.
   **Verrouiller** locks it at once.
8. The tablet never reaches the back-office pages: opening `/settings` on it shows the
   sign-in page. **Révoquer** stops it at once; after 20 wrong PINs within an hour, a
   tablet is suspended and **Réactiver** lifts the suspension.

Phones and tablets only allow the camera over `https://` (or on `localhost`), so scanning on
a real tablet needs staging; locally, try it in a laptop browser.

## 9. Not in the demo yet

| Feature                                                      | Task |
| ------------------------------------------------------------ | ---- |
| Booking emails and reminders (bookings show only in the app) | 13.x |
| Automatic no-shows at closing and the booking restriction    | 10.2 |

## 10. Full test run (what CI runs)

```bash
pnpm lint && pnpm format:check && pnpm typecheck
pnpm test:coverage                                   # shared, admin and mobile unit tests (80% minimum)
pnpm db:test && pnpm db:test-coverage                # database tests, every function covered
pnpm exec supabase db lint --level warning --fail-on warning
pnpm functions:test                                  # Edge Functions (needs Deno)
pnpm --filter @dartclub/admin exec playwright install chromium   # first time only
pnpm --filter @dartclub/admin test:e2e               # browser tests; builds and serves the back-office itself
pnpm --filter @dartclub/mobile check:expo            # Expo dependency check
```

The browser tests create and delete their own accounts, so they leave your demo data
alone. `pnpm db:reset` does wipe everything, including your admin account.

To stop: Ctrl-C in the dev servers, then `pnpm db:stop`.

## Troubleshooting

- **Locked out or suspended** after too many codes: `pnpm db:reset` starts over.
- **The phone cannot connect:** the computer's Wi-Fi address changed (update
  `apps/mobile/.env.local` and restart Expo), or a firewall blocks port 54321.
