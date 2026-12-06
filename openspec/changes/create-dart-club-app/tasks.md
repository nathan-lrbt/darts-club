# Tasks

Every task that adds code also adds its tests, and the CI coverage gate (≥ 80% per TypeScript package, plus a test for every database function and policy) must stay green when the task is merged.

## POC milestone: staging demo

Goal: a deployed staging environment showing the core loop end to end. A player signs up (new-device email code), checks in at the bar screen, progresses on loyalty objectives, has a reward redeemed on the staff tablet with a PIN, and books a lane; staff and admin sign in with an authenticator. The POC follows the same rules as the rest of the project: tests, the coverage gate, security checks and deployment through CI.

Build these tasks first, in this order (the tasks themselves stay in their groups below):

- **Foundation:** 1.1–1.14, 1b.1–1b.5, 2.1–2.3
- **Accounts and security:** 3.1–3.8, 4.0–4.6, 4.8–4.10, 4.12
- **Venue and check-in:** 5.1–5.4, 6.1–6.3
- **Loyalty and rewards:** 8.1–8.4, 8.6, 8.8, 9.1, 9.2, 9.5
- **Bookings:** 10.1, 10.3, 10.4
- **Back-office essentials:** 15.1, 15.2, 15.7

Deferred until after the POC: game scoring (7), training (11), tournaments (12), notifications other than auth emails (13; booking confirmations appear only in the app during the POC), news (14), admin editors (8.5, 8.9, 9.4), and the remaining items of groups 3, 4, 6, 8, 9, 10 and 15. Loyalty progress in the POC comes from visits, self-declared and witnessed claims, and staff validation; game-based metrics arrive with group 7. Until then, the objectives counted from games, training, tournaments and referrals use interim manual modes (8.11).

Once the tasks above are done:

- [x] P.1 Configure an EAS `preview` profile pointing to staging and build an installable Android APK (plus an iOS build if the Apple Developer account exists); verify the app installs from the EAS link and signs in against staging (verified 2026-12-06 with an Android APK: installs from the EAS link, signs in against staging with the new-device code; no iOS build, as there is no Apple Developer account yet)
- [ ] P.2 Run the POC demo on staging:
  1. a new player signs up and verifies their device
  2. they check in by scanning the bar screen
  3. they complete Rookie objectives and level up
  4. staff redeem the Rookie reward on the enrolled tablet with a PIN
  5. the player books and cancels a lane, and staff see it in the calendar
  6. an admin signs in with an authenticator

  Record the run, issues found and follow-ups in `docs/poc-demo.md`.

## 1. Repository, GitHub and tooling setup

- [x] 1.1 Initialize git with a `.gitignore` that excludes `projet_bar_flechettes.md`, `.env*` except `.env.example`, Supabase local state, EAS credentials and keystores; verify with `git check-ignore projet_bar_flechettes.md` and `git status` that the file is not tracked
- [x] 1.2 Create the pnpm workspace (`apps/mobile`, `apps/admin`, `packages/shared`, `supabase/`) with shared TypeScript, ESLint and Prettier configs; verify `pnpm install && pnpm -r typecheck` succeeds
- [x] 1.3 Add `LICENSE` (MIT), `NOTICE` and a README section excluding the 1205 DART CLUB name and brand assets, plus `SECURITY.md` (private reporting, secret rotation procedure), `CODEOWNERS`, and PR/issue templates; verify that GitHub detects the MIT licence on the repository page
- [x] 1.4 Scaffold `apps/mobile` (Expo, expo-router, TypeScript, Jest with `jest-expo` and React Native Testing Library) with five placeholder tabs; verify it boots in a development build and `pnpm --filter mobile test` runs (verified 2026-12-06: the staging preview APK, a native build, boots and signs in; counted as the boot check)
- [x] 1.5 Scaffold `apps/admin` (Next.js App Router, Tailwind, shadcn/ui, Vitest with Testing Library) with a placeholder layout; verify that `pnpm --filter admin build` and `test` succeed
- [x] 1.6 Set up `packages/shared` with Vitest, i18next catalogs (`fr`, `en`) and theme tokens (black, bottle green, gold); verify `pnpm --filter shared test` runs
- [x] 1.7 Initialize the Supabase CLI project with a pgTAP test folder; verify that `supabase start` and `supabase test db` run locally
- [x] 1.8 Configure coverage thresholds of 80% (lines, branches, functions, statements) in each package's config file, with documented exclusions; verify that the test command fails when a deliberately uncovered file is added, then remove the file
- [x] 1.9 Write `scripts/check-db-test-coverage.ts`, which lists the public/app schema functions and RLS policies and fails if any is not referenced by a pgTAP file; verify with a dummy untested function that it fails
- [x] 1.10 Add the GitHub Actions CI workflows:
  - CI: lint, typecheck, coverage per package, pgTAP, DB test coverage check, gitleaks, dependency review
  - CodeQL (JavaScript/TypeScript and Actions)
  - hardening: `permissions: read-all`, actions pinned by SHA, no `pull_request_target`

  Verify a pull request shows all checks and the coverage summary.
- [x] 1.11 Publish the public GitHub repository and configure it:
  - ruleset on `main`: pull requests only, required checks, linear history, no force-push or deletion
  - secret scanning with push protection and private vulnerability reporting
  - Dependabot alerts and weekly updates for npm and Actions
  - environments `staging` and `production`, with a required reviewer on production

  Verify that a push of a test secret is blocked and a direct push to `main` is refused.
- [x] 1.12 Set up `packages/shared/logging` (JSON logger, request IDs, redaction of the key denylist and email/JWT/URL-query patterns); verify with Vitest that every sensitive field and pattern is redacted
- [x] 1.13 Create the Sentry organization in the EU region with projects for mobile, admin and functions. Configure `sendDefaultPii: false`, IP storage off, `beforeSend`/`beforeBreadcrumb` redaction, release/environment tags, 10% tracing, EAS source-map upload, and alert rules (new issue, error spike); verify with a test error per app that it arrives without personal data (verified 2026-12-06 on staging: one test error each from the back-office, the app and verify-device arrived in the EU projects with environment staging and a release, redacted, with no IP or user beyond an ID, readable app stacks from the uploaded source maps, and the new-issue alert emails sent)
- [x] 1.14 Write `README.md`: local setup, environments, required secrets (names only), release commands, coverage and security rules for contributors; verify that a clean clone can follow it to a running local stack (2026-12-05: a fresh clone installed from the lockfile, passed the type checks and the 762 unit tests, and served the back-office against the local stack; the app on a phone is covered by docs/demo.md and P.2)

## 1b. Server hosting (design decision 25)

- [x] 1b.1 Write `apps/admin/Dockerfile` (multi-stage, standalone, non-root) and `deploy/compose.yaml` (Caddy and admin, internal network, read-only, dropped capabilities, healthcheck, log rotation); verify that `docker compose up` serves the admin app over HTTPS locally with Caddy's internal CA
- [x] 1b.2 Add CI jobs for hadolint, a Trivy image scan (fail on fixable HIGH/CRITICAL), and pushing the image to GHCR tagged with the SHA, plus Dependabot for Docker base images; verify that a deliberately vulnerable base image fails the scan
- [x] 1b.3 Write `deploy/bootstrap.sh` and `docs/ops/vps.md`:
  - deploy user and SSH keys only, no root login
  - ufw with 80/443 and SSH (LAN only on the homelab VM), fail2ban
  - unattended-upgrades
  - Docker install, env file permissions
  - snapshots (Proxmox for staging, the provider's for production); homelab router forwarding, VM isolation and dynamic DNS

  Run it on the staging VM and verify with an external port scan (only 80/443 open from the internet) and failed password and root SSH logins. (2026-12-05 on the staging VM: root and password logins refused; from a mobile network only 80/443 open, both to the homelab proxy, the extra 21/554/1723 being the carrier's, as for any host; port 80 of the VM reachable from the proxy only)
- [x] 1b.4 Point the staging subdomain to the homelab VM (and later the production one to the VPS) and configure the Caddy site addresses; verify that HTTPS works with valid Let's Encrypt certificates and an A or better on an SSL test (staging, 2026-12-05: behind the homelab's Nginx Proxy Manager, which holds the certificate, A+; Caddy serves plain HTTP behind it. The production subdomain is checked with 16.4)
- [x] 1b.5 Write `deploy/deploy.sh` (pull the SHA tag, `compose up`, wait for health, roll back on failure), the staging pull timer (new `main` image every 5 minutes, failed versions not retried) and the GitHub Actions production deploy job (manual approval, forced-command SSH key, pinned host key); verify a staging deploy and an automatic rollback with a broken image (2026-12-05 on the staging VM: the timer deployed new `main` images, and a broken copy of the running image was rolled back to it, healthy again within seconds; the production job runs for the first time with 16.4)

## 2. Localization and shared helpers

- [x] 2.1 Implement the date/time helpers in `packages/shared` (Europe/Zurich, `visit_day` past midnight, DST) and the `CHF 1'234.50` formatter; verify with Vitest cases around midnight and both DST changes
- [x] 2.2 Implement the `{fr, en}` content type, a `t()` fallback helper and a language-detection rule (French default, English when the device is English); verify with Vitest
- [x] 2.3 Add the SQL `t(jsonb, lang)` helper and a CHECK constraint helper requiring `fr`; verify with pgTAP

## 3. Accounts and access control (specs: user-accounts, access-control)

- [x] 3.1 Migration: a `profiles` table (names, nickname, avatar, birthdate, phone, language, role, status, accepted terms versions) created by a trigger on `auth.users`; verify the schema with pgTAP
- [x] 3.2 Add the SQL helpers `is_staff()`, `is_admin()` (role plus `aal2`) and `session_verified()`, the Custom Access Token hook (role and status claims), and a trigger protecting the last admin; verify with pgTAP (claims present, `aal1` staff refused, last-admin demotion refused)
- [x] 3.3 Add the RLS on profiles: owner reads and writes when the session is verified, staff/admin read, other players see nicknames only; verify with pgTAP for each role and for unverified sessions
- [x] 3.4 Configure Supabase Auth on staging (checklist: `docs/ops/supabase-auth.md`): the Before User Created and Custom Access Token hooks, email/password, required verification, minimum 10 characters, leaked-password protection, French and English templates, Brevo SMTP with the verified sender, TOTP MFA enabled, secure password change with the current password required, email changes confirmed by both addresses, 30-day inactivity timeout, redirect allow-list (staging and production subdomains, `dartclub1205://`, local); verify sign-up, verification and reset with a real inbox (2026-12-06 on staging: hooks, Brevo SMTP and API with the authenticated domain, three bilingual templates, sign-in rules, TOTP, URLs with the `/email-confirmed` Site URL; sign-up, new-device code, password reset and email change to both addresses checked with a real inbox, SPF, DKIM and DMARC pass. Staging is on the Free plan: leaked-password protection and the 30-day inactivity timeout move to 16.4)
- [x] 3.5 Add a sign-up trigger/RPC enforcing the minimum account age from settings and blocking players from editing their birthdate; verify with pgTAP (age 15 refused, 16 accepted, edit refused)
- [x] 3.6 Mobile: sign-up (terms/privacy), sign-in, verify-email gate, forgot password, secure-store session; verify with RNTL tests for the forms and flows, plus a manual run on device
- [x] 3.7 Mobile: profile screen and editing (nickname, avatar to Storage, phone, language, email change); verify with RNTL tests and that the language switch re-renders
- [x] 3.8 Add the `player_qr_token()` and `verify_player_token()` RPCs (HMAC with a Vault secret, 120 s validity), plus the "My QR" modal with auto-refresh; verify with pgTAP (valid, expired, tampered) and an RNTL test of the refresh timer
- [ ] 3.9 Add a data-export Edge Function (JSON in private Storage with a signed link) and an account-deletion RPC (requires the 5-minute re-authentication, `app.require_recent_auth()`) with an anonymization job ("Former player"); verify with tests that no personal fields remain after deletion
- [ ] 3.10 Implement account suspension, enforced in the RPCs and at sign-in; verify with pgTAP that a suspended user cannot book, check in or sign in

## 4. Account security (spec: account-security)

- [x] 4.0 Migration: `audit` schema, `audit.write()` with business/security category, INSERT-only privileges and an update/delete-blocking trigger, hash chain with an advisory lock, `audit.verify_chain()`, retention job (1 year / 2 years) with checkpoints, admin read RPC; verify with pgTAP (update/delete refused even for admin, chain valid, tampering detected, retention keeps the chain verifiable, player/staff read refused)
- [x] 4.1 Migration: `trusted_devices` (hashed token, expiry), `verified_sessions`, `device_codes` (hashed code, expiry, attempts), `rate_limits`, plus a `rate_limit()` helper writing security events to the audit log; verify with pgTAP (window counting, rejection, audit row)
- [x] 4.2 Build the `verify-device` Edge Function: Turnstile check, trusted-token fast path, 6-digit email code via Brevo (10 minutes, 5 attempts), session verification, issuing a new 90-day trust token, rate limits per user and per IP; verify with Deno tests for each branch
- [x] 4.3 Mobile: new-device code screen, trust-token storage in secure-store, "sign out of all devices"; optional TOTP enrollment, challenge and removal for players; verify with RNTL tests and on device (new device, known device, TOTP player) (verified 2026-12-06 on staging: new device asks for the emailed code, known device signs in without one, and a player with an authenticator is asked for its code instead, then can remove it)
- [x] 4.4 Enable Turnstile CAPTCHA in Supabase Auth and render the widget for sign-up, sign-in and reset in the mobile app (WebView) and the admin app; verify that a request without a token is rejected on staging (2026-12-06 on staging: widget `dartclub-staging`, secret in Auth and `verify-device`, site key on the back-office; a password sign-in without a token answers `captcha_failed`; back-office sign-in and re-authentication, and in the app sign-in, sign-up, password reset and a new-device code all work with tokens. The app's site key reaches installed builds with P.1)
- [x] 4.5 Admin: enforce TOTP enrollment and the challenge for staff/admin (`aal2` middleware), backup factor enrollment, 12-hour idle check; verify with Playwright (no factor leads to enrollment, wrong code refused, idle session expired)
- [x] 4.6 Add re-authentication checks (password plus OTP/TOTP within 5 minutes) for deletion, email/password change, factor changes, role changes, factor resets and device enrollment; verify with pgTAP/Deno tests (stale session refused)
- [x] 4.7 Add the `admin_reset_factors` RPC (requires the 5-minute re-authentication, `app.require_recent_auth()`; deletes factors and sessions in the database, audited) and the owner-only `app.break_glass_reset_factors`, plus `docs/security/break-glass.md`; verify with pgTAP and a dry run on staging. The reset button comes with the member detail page
- [x] 4.8 Add the staff PINs: an RPC to set a PIN from an `aal2` session (bcrypt hash, trivial-PIN denylist), the `pin_attempts` lockout (5 per member, 15 minutes; 20 per device per hour suspends the device), and admin notification; verify with pgTAP
- [x] 4.9 Add staff-device enrollment and revocation:
  - admin RPCs for the `staff_devices` table (created with 4.8, as PIN checks suspend devices), requiring the 5-minute re-authentication (`app.require_recent_auth()`), including re-activation of a suspended device
  - HttpOnly device cookie on the `/device` route group
  - server-action allowlist with an internal HMAC header checked in SQL

  Verify with pgTAP and Playwright: a revoked device is rejected, an admin route is unavailable on a device, and a forged acting-staff id is rejected.
- [x] 4.10 Admin staff-device UI: lock screen (pick name, enter PIN), 60-second idle lock that hides data, PIN confirmation on every write, and the scan screen, the player card (15.2) and the staff calendar (10.4) on devices; verify with Playwright (redeem on device attributed to the right staff member, idle lock)
  - [x] 4.10a lock screen (pick name, PIN), signed 60-second unlock window, idle lock that hides data, scan screen with a read-only player card credited to the staff member and the device
  - [x] 4.10b actions from the player card on devices (check-in, redeem, validate, increment), each confirmed with the PIN
  - [x] 4.10c the staff calendar (10.4) on devices, each change confirmed with the PIN
- [ ] 4.11 Wire the security alerts (PIN or device lockouts, revoked device used, 5 failed staff sign-ins in 15 minutes, factor reset, chain failure) to the outbox for admins and `OWNER_ALERT_EMAIL`, plus the nightly external anchor of the head hash; verify with pgTAP that each event enqueues an alert
- [x] 4.12 Add the security headers (CSP with nonces, HSTS, frame-ancestors, Referrer-Policy, Permissions-Policy camera on scan pages); verify with a test asserting the headers on key routes

## 5. Venue configuration (spec: venue-configuration)

- [x] 5.1 Migration: `resources`, `opening_hours`, `opening_exceptions` and a typed `settings` table with defaults and validation, all audited through `audit.write`; verify with pgTAP (invalid setting rejected, audit row written)
- [x] 5.2 Seed 7 electronic lanes, 3 traditional lanes, 6 tables, default opening hours and every default parameter; verify with a seed test that counts resources and settings
- [x] 5.3 Add the SQL helpers `opening_window(day)` and `is_open(ts)` (closing after midnight, exceptions); verify with pgTAP (17:00–02:00, closed day)
- [x] 5.4 Admin: settings, resources and opening-hours pages (admins only); verify with Playwright that editing a parameter creates an audit entry

## 6. Check-in (spec: venue-check-in)

- [x] 6.1 Migration: `display_devices` (hashed key), `visits`, and the RPCs `get_checkin_token`, `check_in`, `staff_check_in` (1 visit per visit day, opening-hours check, grace window, booking marked arrived, rate-limited); verify with pgTAP (valid, stale, forged, closed, second scan, after midnight, arrival)
- [x] 6.2 Admin: display-device pairing (Devices page: add with a one-time link, QR code and key; revoke) and the full-screen `/display/checkin` page with rotation and an offline state; verify with a component test of the rotation and manually on a tablet
- [x] 6.3 Mobile: in-app scanner routing venue tokens, `/r/<code>` links from any host in `KNOWN_LINK_HOSTS`, and player QR codes; verify with RNTL/unit tests for each code type and host
- [ ] 6.4 Configure `PUBLIC_BASE_URL` and `KNOWN_LINK_HOSTS`, serve the AASA and assetlinks files from the admin app, generate temporary printable QR sheets and NFC payloads; verify that a link on the staging subdomain opens the app on the lane screen

## 7. Game scoring (spec: game-scoring)

- [ ] 7.1 Implement the scoring engine in `packages/shared` (X01 with optional double-out and bust, Cricket, Free; checkout suggestions; stat derivation); verify with comprehensive Vitest suites
- [ ] 7.2 Migration: `games`, `game_participants`, `game_turns`, `game_player_stats`, plus the RPCs `start_game`, `submit_scored_game` and `submit_summary_game` with plausibility limits, a daily cap, flagging and pending credit; verify with pgTAP (score over 180, inconsistent summary, 31st game flagged, late check-in credit)
- [ ] 7.3 Mobile: start-game flow (lane, type, participants by QR or nickname, guests) and turn-by-turn scoreboard with corrections; verify with RNTL tests and a full 501 on device
- [ ] 7.4 Mobile: electronic-lane summary form and game history with personal best; verify with RNTL tests that the summary feeds the stats screen

## 8. Loyalty progression (spec: loyalty-progression)

- [x] 8.1 Migration: `levels` (position, threshold, active), `objectives`, `player_metrics`, `objective_completions`, `objective_claims`, `player_levels`; verify the schema and constraints with pgTAP (threshold ≤ active objectives)
- [ ] 8.2 Add triggers keeping `player_metrics` up to date from visits, games, training, tournaments and referrals; verify with pgTAP that each metric increments
- [x] 8.3 Add `evaluate_objectives(player)` with level unlock and locked-level catch-up; verify with pgTAP (automatic completion, level up, catch-up)
- [x] 8.4 Add the RPCs `claim_self_declared`, `request_witness`, `witness_lookup`, `witness_confirm`, `staff_validate`, `staff_increment`, `staff_override` and `revoke_completion`; verify each rule with pgTAP
- [ ] 8.5 Add admin structure RPCs (add, rename, reorder, remove with a target level, threshold changes, objective activation) and the batched `reevaluate_all_players()` job; verify with pgTAP (add a 6th level unlocks for eligible players, a lowered threshold unlocks, removal moves players, invalid threshold refused)
- [x] 8.6 Seed the 5 default levels and 50 objectives in French and English, with modes from the spec catalog; verify with a seed test (10 active objectives per level)
- [ ] 8.7 Implement referrals: a referral code at sign-up, credited on the friend's first visit; verify with pgTAP
- [x] 8.8 Mobile: Loyalty tab (dynamic levels, progress bars, locked state, claim and witness actions), home overview with a dynamic total and next objective, celebrations; verify with RNTL tests on seeded data
- [ ] 8.9 Admin: level and objective editor (add, remove with target choice, reorder, threshold, count, French/English texts, badge upload, mode and metric); verify with Playwright
- [ ] 8.10 Add the nightly suspicious-activity flagging into `review_items`; verify with pgTAP on fixture data
- [x] 8.11 Interim POC modes: score feats witnessed; games, lanes and play time self-declared (play time as one claim); training, tournaments, club challenges and referrals validated by staff; verify with pgTAP that only visits and account creation stay automatic and that a player can claim a former game objective
- [ ] 8.12 Switch the interim objectives back to automatic (with their metrics, kinds and targets from the spec catalog) as groups 7, 11, 12 and task 8.7 deliver their metrics, keeping completions already earned; verify with pgTAP

## 9. Rewards (spec: loyalty-rewards)

- [x] 9.1 Migration: `rewards`, `reward_triggers`, `player_rewards`; seed the default level rewards; verify with pgTAP that a level unlock grants the right rewards and that a trigger change only affects later unlocks
- [x] 9.2 Add `redeem_reward` (staff or staff device with PIN, single use, age rules, expiry) and `grant_reward`; verify with pgTAP (17-year-old with distilled refused, 16-year-old with fermented accepted, double redemption, expired, granted reward cannot be deleted) (2026-12-05: covered by `160_rewards` and, for the staff device with PIN, `280_device_card_actions`; double redemption is serialized by a row lock)
- [ ] 9.3 Add the daily expiry job with 7-day reminders and an extension for players under age; verify with pgTAP
- [ ] 9.4 Admin: reward catalog editor and trigger management (attach/detach per level, objective or challenge); verify with Playwright
- [x] 9.5 Mobile: wallet (available, redeemed, expired; "available from <date>") and badges/status on the profile; verify with RNTL tests

## 10. Bookings (spec: bookings)

- [x] 10.1 Migration: `bookings` and `resource_blocks` with `tstzrange` and a GiST exclusion constraint, `available_slots()`, and the booking RPCs (rate-limited); verify with pgTAP (concurrent overlap, horizon, notice, limit, late cancellation, atomic modify)
- [ ] 10.2 Add the no-show job and restriction logic; verify with pgTAP
- [x] 10.3 Mobile: Book tab and My bookings; verify with RNTL tests including the race message with alternatives
- [x] 10.4 Admin: staff calendar (also in staff-device mode) with blocks and Realtime, and today's bookings on the player card (15.2); verify with Playwright (phone booking, block with overlap cancellation)

## 11. Training (spec: training)

- [ ] 11.1 Migration: `training_modules`, `exercises`, `training_sessions`, `club_challenges`, `challenge_completions`; seed the modules and exercises; verify with pgTAP (sessions under 5 minutes or beyond 5 a day not counted, challenge window)
- [ ] 11.2 Mobile: module and exercise list, guided session, offline queue; verify with RNTL tests and an airplane-mode run on device
- [ ] 11.3 Mobile: per-exercise stats and record celebration; verify with RNTL tests on seeded sessions
- [ ] 11.4 Admin: exercise and club challenge editors; verify with Playwright that a published challenge appears in the app's data

## 12. Tournaments (spec: tournaments)

- [ ] 12.1 Implement the bracket engine in `packages/shared`; verify with Vitest for 4–16 teams, including 13
- [ ] 12.2 Migration and RPCs for tournaments, templates, teams, the waiting list, matches, start, results (correction lock, walkover) and cancellation, with lane blocks; verify with pgTAP
- [ ] 12.3 Add the template-generation, invite-expiry and waiting-list jobs and objective credit when a tournament finishes; verify with pgTAP
- [ ] 12.4 Mobile: tournament list and detail, registration, invitations, live brackets; verify with RNTL tests and on two devices
- [ ] 12.5 Admin: tournament and template editor, presence, seeding, start, match board and results (also in staff-device mode); verify with Playwright (a full 8-team tournament)

## 13. Notifications (spec: notifications)

- [ ] 13.1 Migration: `device_tokens`, `notification_preferences`, `notification_outbox`, `notifications`; verify with pgTAP
- [ ] 13.2 Build the `dispatch-notifications` Edge Function (French/English templates using `PUBLIC_BASE_URL`, Expo Push, Brevo API, preferences, retry, invalid-token cleanup, failure log); verify with Deno tests that mock both providers, plus one staging run
- [ ] 13.3 Wire the outbox producers for every event in the spec; verify with pgTAP
- [ ] 13.4 Mobile: push permission, token registration, deep links, notification list, preferences; verify with RNTL tests and on device
- [ ] 13.5 Admin: broadcast composer (sent now or scheduled) and the email failure log; verify on staging that a scheduled broadcast arrives

## 14. Club news (spec: club-news)

- [ ] 14.1 Migration: `news_posts` with RLS hiding unpublished posts from players; verify with pgTAP
- [ ] 14.2 Admin news editor and mobile home feed; verify with Playwright and RNTL tests that a scheduled post appears only after its date

## 15. Admin console (spec: admin-console)

- [x] 15.1 Admin: role-based navigation (personal `aal2` sessions only for admin pages); verify with Playwright that a player is refused and staff cannot open the settings
- [x] 15.2 Admin: scan-first screen and player card in personal mode (the back-office opens on it; check-in, redeem, staff validation and counters from the card); verify with Playwright using an injected token, and manually on a phone. The staff-device mode of the card comes with 4.10, and today's bookings on the card with 10.4
- [ ] 15.3 Admin: member search and detail, role management, factor reset, suspension, birthdate correction, restriction lift, device list; verify with Playwright
- [ ] 15.4 Admin: review queue with actions; verify with pgTAP for the cascade and Playwright for the UI
- [ ] 15.5 Admin: statistics dashboard with CSV export; verify the figures against fixture data
- [ ] 15.6 Admin: audit and security log viewer with filters and a chain-status indicator; verify that redemptions, PIN lockouts and device revocations appear
- [x] 15.7 Add the `/api/health` route and the `health` Edge Function (status and version only), and configure the free uptime monitor (every 5 minutes, email after 2 failures); verify that stopping the local backend triggers a failing check and that the responses contain nothing else (2026-12-06: Better Stack monitors for the staging back-office and the staging `health` function; stopping the staging admin container raised the email alert, which resolved when it started again; the local function answers 503 with the database stopped; the production monitors come with 16.4)

## 16. Release readiness and integration

- [ ] 16.1 Run an end-to-end scenario on staging:
  1. sign up and verify a new device
  2. check in and play a scored game
  3. complete an objective and level up
  4. redeem the reward on the staff tablet with a PIN
  5. book, then cancel
  6. take a tournament through to its results
  7. an admin adds a level and changes a reward

  Record the results in `docs/qa-checklist.md`.
- [ ] 16.2 Run a security review on staging: RLS negative tests pass, CodeQL is clean, no secrets in history (gitleaks full scan), headers checked, rate limits and lockouts exercised, Sentry events and logs sampled for personal data, audit chain verified; record the findings and fixes in `docs/security/review-<date>.md`
- [ ] 16.3 Configure EAS Build/Submit/Update profiles and channels, associated domains from env, store listings and privacy labels; verify that TestFlight and Play internal builds install and receive an OTA update
- [ ] 16.4 Deploy the admin stack to production on the VPS (manual approval), apply migrations and seed data to Supabase production, configure its Auth from `docs/ops/supabase-auth.md` including the Pro-plan leaked-password protection and 30-day inactivity timeout, create the first admin with TOTP and enroll the bar tablet; verify a production smoke test (MFA sign-in, scan, check-in display, device PIN)
- [ ] 16.5 Update the privacy policy draft with the log retention periods and the use of Sentry (EU), and document the monitoring accounts and their MFA in `SECURITY.md`; verify the club reviews the text
- [ ] 16.6 Write `docs/staff-guide.md` (tablet PIN, scan, redeem, calendar, check-in fallback, tournaments), `docs/admin-guide.md` (settings, levels, rewards, news, roles, devices, factor resets) and `docs/ops/domain-switch.md`; verify that a staff member can follow the guide during the beta

## Workflow follow-up

- When the club gets its domain, follow `docs/ops/domain-switch.md`: DNS records to the VPS and SPF/DKIM/DMARC, Caddy site addresses, Brevo, Supabase Auth URLs, `PUBLIC_BASE_URL`, `KNOWN_LINK_HOSTS`, a new store build, then print the final stickers and NFC tags.
- Contact the club for the remaining open items in design.md: Supabase region, real table count, brand assets, legal texts.
- Archive the change after implementation is reviewed and the beta is validated.
