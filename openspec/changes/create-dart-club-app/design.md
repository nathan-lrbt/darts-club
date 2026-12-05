# Design

## Context

This is a greenfield project; the repository contains only the planning documents (`projet_bar_flechettes.md`, `openspec/`). The project will be the owner's first one run with full software-engineering discipline. See proposal.md for the motivation and scope, and `specs/` for the requirements.

The constraints that shape the approach:
- **Low maintenance.** There is no in-house developer, so we favor managed services, a single language (TypeScript) everywhere, and few moving parts.
- **Little staff time.** Staff are busy at the bar, so the only routine staff action should be a QR scan when a reward is redeemed. Everything else runs on automatic processes or on the players themselves.
- **No machine integration.** No connection to the Connection Darts machines. Game data comes from players: in-app scoring on traditional lanes, summaries for electronic lanes.
- **Swiss context.** Europe/Zurich time, CHF, the nLPD (Swiss data protection act), and alcohol ages of 16 for fermented and 18 for distilled drinks.
- **Platforms.** Store apps for iOS and Android, plus a web back-office.
- **Public repository.** The code is open source (MIT) on GitHub, so anyone can read the access rules. Security rests on server-side enforcement and secrets that never enter the repository, not on hidden code.
- **Security first.** Staff and admins must use an authenticator app; players verify each new device by email. Every security decision is listed in the account-security spec.
- **Quality gate.** At least 80% test coverage in every TypeScript package, and a test for every database function and RLS policy, enforced by CI.
- **Temporary domain.** The prototype and staging run on subdomains of the owner's existing domain. The switch to the club's own domain must need no code changes. The owner's domain is configuration only and never committed.
- **Self-hosted web tier.** The back-office runs in Docker on servers the owner operates (also a learning goal): staging on a VM in the owner's homelab, production on a rented VPS. The database stays managed.

## Goals / Non-Goals

**Goals:**
- One TypeScript monorepo: shared domain logic is written once and used by the mobile app, the admin app and the tests.
- Business rules enforced in the database (Row Level Security and transactional functions), so the two clients cannot diverge and a forged request cannot bypass them.
- Every business parameter is data, editable by the admin, never a code constant (see the venue-configuration spec).
- Most fixes can ship without an app store review, using over-the-air (OTA) updates.

**Non-Goals:**
- Running our own servers, containers or queues.
- Offline-first sync. The app needs connectivity except for training sessions, which are buffered locally and sent when back online.
- Multi-venue or multi-tenant support. The schema keeps it possible later, without building for it now.
- Payments, leaderboards, machine integration and segmented notifications (all V2).

## Decisions

### 1. Stack: Expo + Supabase + Next.js, in a pnpm monorepo

```
apps/mobile     Expo (React Native, TypeScript, expo-router)    → iOS / Android via EAS
apps/admin      Next.js (App Router, TypeScript, standalone)    → Docker image (homelab VM, VPS)
                  └─ /display/checkin  (bar screen page)
packages/shared zod schemas, domain types, i18n strings,
                scoring engine, bracket engine, date/CHF helpers
supabase/       migrations (SQL), RLS policies, RPC functions,
                Edge Functions (Deno), seed data, pgTAP tests
```

- **Why:** the user chose it, and it means one language and one backend, with no servers to run. Supabase provides Auth (email/password, verification, reset), Postgres, Realtime, scheduled jobs (pg_cron) and Edge Functions as managed services.
- **Alternatives:** an admin built into the Expo web build (less code, but a weaker desktop UX; the user preferred a separate admin); Firebase (NoSQL makes the bookings and brackets logic harder); a PWA only (no store presence).
- Workspace tooling: pnpm workspaces. We don't add Turborepo; it can come later if builds get slow.

### 2. Business logic lives in Postgres functions, clients stay thin

- Reads go through supabase-js with RLS policies matching the access-control spec.
- Writes with rules (create/modify/cancel a booking, check in, submit a game, claim an objective, witness, redeem, enter a tournament result, generate brackets) are **`SECURITY DEFINER` RPC functions**. Each runs in one transaction and checks the caller's role from `auth.uid()`.
- Direct table writes are limited to simple self-owned data (profile fields, notification preferences, training sessions).
- **Why:** atomicity (booking races, double redemption) and a single source of truth shared by the mobile and admin apps.
- **Alternative:** Edge Functions for all writes. That means more cold starts and multi-step transactions handled by hand. Edge Functions are used only where we need external HTTP or secrets (push, email, data export).

### 3. Roles carried in the JWT

`profiles.role` (`player`|`staff`|`admin`) and `profiles.status` (`active`|`suspended`) are the sources of truth. A Supabase **Custom Access Token hook** copies role and status into the JWT claims, so RLS policies read `auth.jwt()` without extra joins. A role change forces a token refresh. RPCs re-check the role against `profiles` for sensitive actions, so a stale token cannot grant access.

Every RLS policy and RPC builds on three SQL helpers, so the security rules live in one place:
- `is_staff()`: role is `staff` or `admin` **and** `auth.jwt()->>'aal' = 'aal2'`, meaning the session passed the authenticator challenge.
- `is_admin()`: role is `admin` and the session is at `aal2`.
- `session_verified()`: true for `aal2` sessions, or for player sessions whose `session_id` claim appears in `verified_sessions` (new-device email code or trusted device done) when the account has no verified authenticator. Once a player adds one, only `aal2` counts, so the authenticator really replaces the email code.

Player-data policies require `session_verified()`. Staff-device calls use a separate path (decision 18).

### 4. Booking integrity through an exclusion constraint

`bookings` and `resource_blocks` store the time range in a `tstzrange` column, with a GiST **exclusion constraint** (`btree_gist`) on `(resource_id, period)` for active statuses. Overlaps are therefore impossible at the database level even under concurrency. The `book_resource` RPC computes candidate resources, tries to insert, and catches the constraint error to propose alternatives. A single SQL function, `available_slots(type, date, party, duration)`, computes availability from opening hours, exceptions, blocks, bookings, the slot grid, the booking horizon and the minimum notice. Tournaments create `resource_blocks`.

### 5. Signed rotating tokens for QR codes

- **Venue check-in token:** an HMAC-SHA256 signature over `(venue, time window index)`. The secret is stored in Supabase Vault. The display page calls the `get_checkin_token(device_key)` RPC every rotation interval. Only devices registered by an admin (an opaque device key stored as a hash) get tokens. `check_in(token)` verifies the token for the current or previous window (the grace period).
- **Player QR token:** an HMAC over `(player_id, issued_at)`, valid for 120 s and generated by the `player_qr_token()` RPC. Staff and witness scans call RPCs that verify it.
- **Resource codes:** static universal links `${PUBLIC_BASE_URL}/r/<resource_code>` (see decision 22). They are printed as QR stickers and written to NDEF NFC tags as a URL record, which iOS and Android open natively without an NFC library. The link opens the app on the "start game on this lane" screen.
- **Why HMAC instead of random tokens in a table:** no storage and no cleanup jobs, and verification is cheap.

### 6. Loyalty engine: event counters, then objective evaluation

- Gameplay and other activity feed a **`player_metrics`** table (`player_id`, `metric`, `value`) through triggers on `visits`, `games`, `game_player_stats`, `training_sessions`, `tournament_*` and `referrals`. Window-based metrics (`good_round_streak`, `best_round_at_least`) are computed when a game is inserted.
- `evaluate_objectives(player_id)` runs after each metric change. It compares the counters with automatic objectives in unlocked levels, inserts `objective_completions(source='automatic')`, then checks level unlock, which grants rewards and queues notifications.
- Each completion stores its `source` (`automatic`, `self_declared`, `witnessed`, `staff`, `staff_override`) and who validated it, so it can be revoked and audited.
- Objectives in locked levels: the counters keep accumulating, and evaluation runs again when a level unlocks (see the loyalty-progression spec).
- Editing an objective's target does not touch existing completions.
- **Alternative:** recomputing from raw events on each read. That is simpler but too slow on the home screen, and it hides completion history.

### 7. Witness flow

The claimant taps "Ask a witness", which creates a pending `objective_claims` row (expiring after 15 minutes). The witness scans the claimant's player QR in their own app. The app calls `witness_lookup(token)`, which returns the claimant's pending claims, and then `witness_confirm(claim_id)`. That function checks that the witness is checked in today, is not the claimant and is within the daily limit. A pg_cron job flags mutual-witness pairs nightly.

### 8. Scoring and bracket engines as pure TypeScript in `packages/shared`

- **Scoring engine:** a reducer `(state, dart) → state` for X01 (bust, double-out), Cricket and Free, plus checkout suggestions and stat derivation. The mobile app uses it live. On submit, the server re-validates the dart list for plausibility with the same rules, implemented in SQL. Only limits and totals are checked in SQL; we don't port the whole engine.
- **Bracket engine:** generates main and consolation brackets (power-of-two sizing, byes to top seeds, qualifying round, reserved slots for quarter-final losers, 3rd-place match) as data: a list of matches with `feeds_from` links. The admin app calls it when the tournament starts. The result is persisted in one RPC (`start_tournament(tournament_id, matches jsonb)`), which validates its shape. Advancing teams after a result is done in SQL (`record_match_result`), by following the `feeds_from` links.
- **Why:** both are logic-heavy and benefit from fast unit tests (Vitest) with many cases.

### 9. Notifications through an outbox

RPCs and triggers insert rows into `notification_outbox` (player, category, template key, params). A pg_cron job every minute calls the `dispatch-notifications` Edge Function through `pg_net`. That function:
- reads the player's language and preferences
- renders the template from `packages/shared` i18n strings (bundled into the function)
- sends push notifications through the **Expo Push API** and emails through **Brevo's** transactional API (free tier, 300 emails/day; see decision 22)
- writes the notification to the in-app `notifications` list
- retries once, and deletes invalid device tokens

Auth emails (verification, reset, email change) use Supabase Auth templates in French and English, sent over Brevo SMTP. Scheduled items (reminders, voucher expiry, scheduled broadcasts) are inserted with a `send_at` time.

### 10. Scheduled jobs (pg_cron)

| Job | Frequency |
| --- | --- |
| Dispatch notification outbox | every minute |
| Flag no-show candidates, auto no-show at closing | every 5 min |
| Booking reminders (enqueue) | every 5 min |
| Expire vouchers, expiry reminders | daily 04:00 |
| Generate tournaments from templates (4-week horizon) | daily 04:00 |
| Promote waiting list / expire partner invites | every 5 min |
| Expire witness claims | every minute |
| Suspicious-activity flags | nightly |
| Process account deletions and data exports | hourly |

### 11. Translatable content as `jsonb` `{fr, en}`

Admin-editable text columns (`title`, `description`, etc.) are `jsonb` objects with a required `fr` key, enforced by a CHECK constraint. A SQL helper `t(jsonb, lang)` and a TypeScript helper fall back to French. UI strings use **i18next** with shared JSON catalogs in `packages/shared/i18n`. Formatting uses `Intl` with `fr-CH` / `en-CH`.

### 12. Mobile app structure

- **Navigation:** expo-router with five tabs, matching the source document: Home, Book, Loyalty, Training and Account. Two modals sit on top: My QR and the scanner.
- **Libraries:** TanStack Query for server state; `expo-camera` to scan QR codes; `expo-notifications` for push; `expo-secure-store` for session storage; `expo-updates` for OTA updates.
- **Builds:** EAS Build profiles for development, preview and production. EAS Update has channels per environment.
- **Visual identity:** black, bottle green and gold, following the brand. Theme tokens are in `packages/shared/theme`.
- **Offline training:** training sessions are queued in local storage and synced when online.

### 13. Admin app structure

- **Auth and access:** Next.js App Router with `@supabase/ssr` cookie authentication. The Next.js proxy (formerly middleware) does quick cookie checks; a server-side data-access layer refuses the `player` role and sends staff/admin sessions below `aal2` to the authenticator challenge or enrollment page. Staff-device mode is a separate route group (decision 18).
- **Security headers:** strict Content-Security-Policy (with nonces), HSTS, `frame-ancestors 'none'`, `Referrer-Policy: strict-origin`, and `Permissions-Policy` allowing the camera for our own origin only, and never on the bar display or the API. Only the scan screen asks for the camera; the other back-office pages allow it too because staff reach the scan screen by client-side navigation, and a page keeps the policy it was first loaded with. The proxy builds them for every response, with a fresh nonce each time. Pages are partly prerendered (Cache Components), and their static shell is built before any request, so its script tags can't carry the nonce. Script files are therefore allowed from our own origin (`'self'`, which serves only our build output). The single inline script React writes into every shell is allowed by its hash. Any other inline script needs the nonce, and `unsafe-inline` is never allowed for scripts. Every browser test fails on a CSP violation, which catches a React or Next.js update that changes the shell. CSP violations are reported to Sentry. Caddy sets HSTS again with the same value.
- **Scanning:** QR codes are read with the browser camera, using `BarcodeDetector` with a `@zxing/browser` fallback.
- **UI:** Tailwind with shadcn/ui components, plus a calendar grid component for the staff calendar. The live bracket view and calendar use Supabase Realtime. The back-office keeps the staff session in HttpOnly cookies, so the browser has no token to read rows through Realtime: a statement trigger on `bookings` and `resource_blocks` sends an empty `changed` broadcast on the public `calendar` topic, and the open calendar reloads itself through the server. Anyone with the publishable key can see *when* the calendar changes, never who, where or what.
- **Check-in display:** the page `/display/checkin` runs full-screen and authenticates with the registered device key, stored in localStorage after an admin pairs the device. Pairing (Devices page, admins after a recent re-authentication) shows the key once, as a link `/display/checkin#key=<key>`, its QR code and the key itself. The key travels after `#`, which browsers never send to the server, and the screen removes it from the address bar once saved. Revoking a device makes its next request fail; the screen then asks to be paired again.

### 14. Environments, CI and hosting

- **Supabase projects:** two, `staging` and `production`, on the Pro plan for production (no pausing, daily backups, point-in-time recovery optional). The region is the EU, with Zurich if available (see Open Questions).
- **CI:** GitHub Actions runs lint, typecheck, unit tests with coverage, pgTAP (against a local Supabase CLI stack) and the security checks of decision 20, and applies migrations to staging on merge. A production deploy is a manual workflow step behind a protected GitHub environment.
- **Admin hosting:** a Docker container per environment, staging on a homelab VM and production on a VPS, each on its own subdomain (decision 25). There are no per-PR preview deploys; pull requests are checked by CI, and `main` deploys to staging automatically.
- **Mobile releases:** EAS Build on release tags, store submission through EAS Submit. JS-only fixes go out through EAS Update.

### 15. Testing strategy

- **Coverage gate:** see decision 21.
- **Vitest:** the scoring engine, bracket engine, i18n fallback, date/visit-day helpers (past midnight, DST), and the admin app's components and server actions (Vitest + Testing Library).
- **Jest (jest-expo) + React Native Testing Library:** mobile screens, hooks and the scanner routing logic, with Supabase mocked at the client boundary.
- **pgTAP:** RLS per role, plus the RPC rules (overlapping bookings, cancellation cutoff, no-show restriction, age rules for redemption, double redemption, check-in token validity, witness constraints, level unlock and the locked-level catch-up, tournament advancement).
- **Playwright smoke tests (admin):** scan, then redeem; the staff calendar; entering tournament results.
- **Mobile:** besides the unit and component tests, a manual checklist on a physical iOS device and a physical Android device before each store release. Automated end-to-end tests on devices are deferred.
- **Security tests:** pgTAP checks for each protected function and policy that it refuses anonymous callers, players, `aal1` staff sessions, unverified player sessions and revoked staff devices where relevant.

### 16. Interpretation choices recorded

- Rookie objective 10, "Réussir un premier défi personnel" (pass a first personal challenge), became **"Complete a first training session"**, which is measurable automatically.
- Challenger objective 10, "3 good rounds in a row", defines a good round as **40+** (admin-editable).
- "Hit the board 10 times" (Rookie) is **self-declared**: it is trivial and electronic lanes don't report it.
- Training sessions count toward objectives automatically. Players log them themselves, without staff validation, with limits of at least 5 minutes per session and at most 5 sessions a day.

### 17. Authentication and MFA

- **Staff and admins:** Supabase Auth's native TOTP MFA. On reaching `aal1`, the back-office checks `mfa.getAuthenticatorAssuranceLevel()`. A session with no factor goes to enrollment; one with a factor goes to the challenge. Two factors can be enrolled as a backup. An admin factor reset is the `admin_reset_factors(user_id, reason)` RPC (admin, re-authenticated within 5 minutes, not on their own account). In one transaction it deletes the member's factors and sessions, clears their failed codes and writes the audit entry, the way role changes end sessions; no Edge Function holds the service-role key for it. Break-glass for the last admin: `app.break_glass_reset_factors(email, note)`, callable only by the database owner from the Supabase dashboard's SQL editor, following `docs/security/break-glass.md`.
- **Authenticator attempt limits:** Supabase Auth's per-attempt hook (MFA verification attempt) is only offered on the Teams plan, and Auth itself only limits MFA calls per IP (15 per minute, bursts of 30). So the limit is enforced in two layers:
  - **Back-office:** each wrong code is recorded (`mfa_record_failure`); after 5 within 15 minutes, the sign-in page refuses further attempts for 15 minutes (`mfa_lock_status`), and the lock is audited. The page reuses one Auth challenge for a whole sign-in.
  - **Direct calls to Auth:** Auth stores challenges, not wrong codes, and one challenge accepts codes until it expires. A trigger on `auth.mfa_challenges` counts unverified challenges per account; at 6 within an hour (setting `security.mfa_challenges_per_hour`) it revokes the account's sessions, suspends the account until an admin reactivates it, and writes a security audit entry. The last active admin is never suspended, only signed out, so the club keeps a way in.
  - An attacker therefore needs the password first, and gets a few hundred guesses per IP at most before the account is cut off, out of a million possible codes. Moving to the Teams plan would allow a strict per-attempt limit in Auth.
- **Players, new device:** Supabase has no native "email OTP as second factor", so we add it:
  1. After a password sign-in, the app sends its stored device-trust token (if any) to `verify-device` (Edge Function).
  2. If the token's hash matches an unexpired `trusted_devices` row for that user, the current `session_id` is inserted into `verified_sessions`.
  3. Otherwise the function emails a 6-digit code (stored as a hash, 10-minute expiry, 5 attempts). When the code is right, it records the session and issues a new device-trust token (random 256-bit, stored in `expo-secure-store`, valid 90 days).
  4. `session_verified()` gates all player data.
- **Players with TOTP:** an `aal2` session satisfies `session_verified()` directly. The email step is skipped.
- **Sessions opened with an email code:** the sign-up confirmation and the password reset use 6-digit email codes entered in the app (no deep links). Such a session already proved mailbox access, so `verify-device` (trust action, from the JWT's `amr`) verifies it and trusts the device without a second code.
- **Split of work:** `verify-device` only authenticates the JWT, checks Turnstile and per-IP limits, and sends the email; codes, attempts, trust tokens and per-user limits live in service-role-only SQL functions covered by pgTAP.
- **Sessions:** Supabase Auth settings are project-wide, so the inactivity timeout there is set to 30 days for players. The stricter 12-hour back-office limit is enforced by the admin middleware, with an idle check on each request. "Sign out everywhere" uses `signOut({ scope: 'global' })` and deletes `trusted_devices`.
- **Re-authentication:** re-authenticating means signing in again with the password (a new session; the previous one is ended) and then passing the second factor: the authenticator, or for players without one a fresh email code (`verify-device` action `reauth`). Auth records the time of each method per session (`auth.mfa_amr_claims`); `app.require_recent_auth()` requires both, in the same session, within 5 minutes (email code time from `verified_sessions`). Our sensitive RPCs call it (role and status changes, display devices; later deletion, factor resets and staff devices).
  - Email, password and authenticator changes go straight to Supabase Auth, which our functions cannot intercept on Free/Pro. The apps run the re-authentication first; the server-side backstop is Auth's own rules (current password required for a password change, both addresses confirm an email change, aal2 required to change factors), and every authenticator added or removed is written to the security audit log with whether the account had re-authenticated. Blocking triggers on Auth's internal tables were rejected: an Auth upgrade could break sign-in or password reset.
- **Alternatives:** TOTP for everyone was rejected because it is too much friction for bar customers. SMS was rejected for its cost and SIM-swap risk. Passkeys are not supported natively by Supabase yet and can be revisited later.

### 18. Staff devices and PINs

- **Enrollment:** an admin (`aal2`, re-authenticated) adds a tablet on the Devices page and gets a single-use pairing link and QR code (`/device/pair#code=…`), valid 15 minutes, as for the bar screen; the admin never signs in on the shared tablet. Opening the link calls `device_pair`, which creates the random 256-bit device secret; the server puts it straight into an HttpOnly, SameSite=Strict cookie scoped to `/device` (Secure outside development), so the secret is never shown. Only hashes of the code and the secret are kept.
- **Requests:** staff-device pages call Next.js server actions. The server calls the `device_*` functions with the **public** key (no service key on the back-office server: a leak of its settings exposes only tablet actions), passing the device secret and, once a PIN is checked, the acting staff id. Each call carries an `x-dartclub-device` header: an HMAC-SHA256, with a key shared by the server (`STAFF_DEVICE_HMAC_KEY`) and Vault (`staff_device_hmac_key`, generated by the migration), over the function, the hash of the device credential, the acting staff id and the time (60 s). The database checks it (`app.check_device_signature`), then the device (`app.device_caller`: not revoked or suspended, active staff member), so a browser cannot call these functions or name another staff member. The device never holds a Supabase user session. A refused revoked or suspended device returns an error instead of raising, so the attempt stays in the audit log as a security event.
- **Unlocking the device:** staff choose their name and enter their PIN to get a 60-second unlock window. The server keeps the window as a signed, short-lived cookie that is refreshed on each action. Every write action also requires PIN confirmation in the same request. The cookie (`dc_unlock`, HttpOnly, `/device`) holds the staff id and expiry with an HMAC bound to the device secret; activity extends it (at most every 20 s). After 60 s without a touch or key, the page hides its data at once, clears the cookie and returns to the lock screen.
- **Writes from a device:** every change (card actions, bookings, statuses, blocks) carries the acting member's PIN, checked by the database in the same call as the change (`device_card_action`, `device_calendar_action`, with the 4.8 lockouts). A device call has no Supabase session, so it names the acting member and device for its transaction (`app.act_as`); `app.acting_user()` and `app.acting_device()` let audit triggers record both, and a signed-in user always takes precedence.
- **PIN storage and lockout:** PINs are stored as bcrypt hashes (`pgcrypto` `crypt` with `gen_salt('bf', 12)`). Staff set them from their own `aal2` session, and a denylist rejects trivial PINs. Lockout counters live in `pin_attempts` and follow the account-security spec.
- **Scope:** the server actions available to devices are an explicit allowlist: scan, check-in, redeem, staff validation and increments, calendar and bookings, blocks, tournament results. Admin routes are not mounted under `/device`.
- **Why:** this gives staff the speed they asked for while keeping MFA for every human sign-in. Admins enroll devices only after their own MFA, and a stolen device is useless without a PIN and can be revoked at once.

### 19. Bot protection and rate limiting

- **CAPTCHA:** Cloudflare Turnstile is enabled in Supabase Auth (CAPTCHA protection) for sign-up, sign-in and password reset. `verify-device` (code requests) checks a Turnstile token itself. The mobile app renders the widget in a WebView component, and the admin app uses the official script.
- **Auth rate limits:** Supabase's built-in auth rate limits (per IP for sign-in, OTP and verification), tightened from the defaults where the dashboard allows.
- **Function rate limits:** an SQL helper `rate_limit(key text, max int, window interval)` uses a `rate_limits` table and a fixed-window counter. It is called at the start of sensitive RPCs (check-in, claims, witness, booking create/modify, export, code requests), and hits are written to the audit log. The same counters protect the `verify-device` function per user and per IP.

### 20. GitHub repository, licence and supply chain

- **Public repository:** MIT `LICENSE`, plus a `NOTICE` and a README section stating that the "1205 DART CLUB" name, logo and brand assets are not licensed. There is also a `SECURITY.md` with private vulnerability reporting enabled, a `CODEOWNERS` file, and pull request and issue templates.
- **Files kept out:** `.gitignore` excludes `projet_bar_flechettes.md`, every `.env*` file except `.env.example`, Supabase local state, EAS credentials and keystores.
- **Protected `main`** (repository ruleset):
  - changes only through pull requests
  - required status checks: lint, typecheck, tests with coverage, pgTAP, CodeQL, dependency review, gitleaks
  - linear history; no force-push and no deletion
  - Signed commits are recommended but not required, to keep friction low for a first project.
- **Security tooling, free on public repositories:**
  - secret scanning with push protection
  - Dependabot alerts, plus weekly Dependabot version updates for npm and GitHub Actions
  - CodeQL for JavaScript/TypeScript and Actions
  - `actions/dependency-review-action` on pull requests
  - `gitleaks` in CI as a second layer
- **Workflow hardening:**
  - `permissions: read-all` by default, widened per job only when needed
  - third-party actions pinned by commit SHA
  - only the `pull_request` trigger, never `pull_request_target`
  - deployment secrets stored in GitHub Environments (`staging`, `production`), with a required reviewer on `production`
  - fork pull requests never get secrets

### 21. Coverage gate

- **Tooling:** `packages/shared` and `apps/admin` use Vitest with `@vitest/coverage-v8`. `apps/mobile` uses Jest (`jest-expo` preset) with `coverageThreshold`.
- **Threshold:** each package fails its test command below **80% lines, branches, functions and statements**. The thresholds are set in config files, never passed as CLI flags, so the gate can't be bypassed in a pull request without the change being visible.
- **Exclusions** are limited and listed in config: generated types, the Expo/Next entry boilerplate, and `*.config.*` files. Adding an exclusion requires a code-owner review, through CODEOWNERS on the config files.
- **SQL:** Postgres has no practical line-coverage tool, so `scripts/check-db-test-coverage.ts` lists every function in the `public` and `app` schemas, and every RLS policy, from the local database. CI fails if any of them is not referenced by at least one pgTAP test file.
- **Reporting:** coverage reports are uploaded as CI artifacts and summarized in the pull request job summary. No external coverage service is needed.

### 22. Temporary domain and later switch

- **Public base URL:** a single `PUBLIC_BASE_URL` setting is used by the admin app, Edge Functions and email templates. It starts as a subdomain of the owner's domain, for example `https://app.<owner-domain>` for production and `https://staging.<owner-domain>` for staging. The real value lives only in server env files and GitHub Environment variables, so the owner's domain doesn't appear in the public repository.
- **Universal links:** the admin app serves `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`. The mobile app's associated domains come from `app.config.ts` and an env variable at build time. The scanner parses `/r/<code>` paths from any host listed in `KNOWN_LINK_HOSTS`, which keeps the temporary host after a switch (see venue-check-in).
- **Email:** Brevo with the temporary subdomain authenticated as a sender domain (SPF, DKIM and DMARC records on the owner's DNS), sending from an address such as `noreply@app.<owner-domain>`. The SMTP and API credentials and the sender are configuration only. Switching to the club's domain means:
  - adding the new domain in Brevo, or moving to another provider
  - publishing the SPF, DKIM and DMARC records
  - updating the Supabase SMTP settings and the secrets
- **Auth redirect URLs:** the Supabase allow-list contains the production and staging subdomains, the Expo scheme `dartclub1205://` and the local development URLs. It gets updated when the domain changes.
- **Switch checklist:** `docs/ops/domain-switch.md` lists every step: DNS records pointing to the VPS, Caddy site addresses, Brevo, Supabase Auth URLs, `PUBLIC_BASE_URL`, `KNOWN_LINK_HOSTS`, a new store build for associated domains, and reprinting the stickers.

### 23. Admin-managed level structure

- **Data model:** `levels` has a `position`, a `threshold` and an `active` flag. `objectives` reference a level. Player progress is stored as `player_levels(player_id, level_id, unlocked_at)`, not as a level number, so adding, reordering or removing levels never rewrites history.
- **Structural changes:** adding, removing, reordering, changing thresholds or activating/deactivating objectives all go through admin RPCs. They validate the rules (the threshold must not exceed the active objectives, at least one level must exist, and a removal needs a target level). After the change, the RPC enqueues `reevaluate_all_players()`, which re-runs `evaluate_objectives` and the level-unlock check in batches through pg_cron. This avoids long transactions on large player bases.
- **Removal:** players currently at the removed level are moved to the target level. Completions on the removed level's objectives stay in history but no longer count. The level is soft-deleted (`active = false`), so audits and history still resolve.
- **Reward triggers:** `reward_triggers` rows link a reward to a level, an objective or a challenge. Grants are done when the unlock happens, so editing triggers only affects future unlocks.

### 24. Logging, monitoring and alerting

- **Audit log storage:** the audit log lives in a dedicated `audit` schema that the API cannot reach directly. Entries are written only by the `audit.write(event, actor, device, target, before, after, category)` function; `category` is `business` or `security`. Admins read through a `SECURITY DEFINER` RPC with pagination and filters.
- **Append-only:** table privileges grant `INSERT` only. A `BEFORE UPDATE OR DELETE` trigger raises an exception unless the session variable `audit.retention = on` is set, which only the retention job does.
- **Hash chain:**
  - Each category (`business`, `security`) is its own chain with its own `seq`, because the two expire at different ages: retention then always removes the oldest part of a chain instead of cutting holes in it.
  - `hash = sha256(prev_hash || canonical_json(entry))`, computed in the insert trigger.
  - A transaction-level advisory lock per chain serializes inserts, so each chain stays linear. Audit volume is low, so contention is negligible.
  - `audit.verify_chain()` runs nightly through pg_cron. On failure it calls `audit.write(... 'audit_chain_broken')` and enqueues alerts.
  - The retention job deletes expired rows (1 year for business, 2 years for security) and records, in the append-only `audit.checkpoints` table, the last deleted row's `seq` and hash per chain, so verification restarts from it.
  - **Limit:** the database superuser could rewrite the whole chain. Copying the daily head hash outside the database (to the Sentry event or an email to the owner) gives a cheap external anchor.
- **Structured logs:** `packages/shared/logging` provides `createLogger({ service })`. It writes single-line JSON with `requestId` (taken from the `x-request-id` header or generated), `userId`, `event`, `level` and `durationMs`, and runs a redaction step first: a key denylist (`password`, `token`, `secret`, `pin`, `code`, `email`, `phone`, `birthdate`, `authorization`, `cookie`...) plus pattern scrubbing of email and JWT shapes and of URL query values. The admin app (server actions, middleware) and the Edge Functions use it, and the mobile app uses it for its few local logs. Production level is `info`.
- **Error and crash tracking:** Sentry with an EU data-region organization.
  - `@sentry/react-native` through the Expo config plugin, with source maps uploaded by EAS
  - `@sentry/nextjs`
  - `@sentry/deno` in Edge Functions
  - Settings: `sendDefaultPii: false`, `beforeSend` and `beforeBreadcrumb` run the same redaction, IP storage disabled in the project settings, user context set to `{ id }` only, `release` and `environment` tags.
  - Performance tracing at a low sample rate (10%) to stay within the free tier.
  - Postgres errors surface through the Edge Functions and the admin app that called them; the SQL itself is not instrumented.
- **Health endpoints:** `GET /api/health` on the admin app returns `{status, version}`. A `health` Edge Function runs `select 1` and returns the same shape. Neither needs authentication, and neither exposes internals.
- **Uptime:** a free external monitor (UptimeRobot or Better Stack free plan) checks both endpoints every 5 minutes, with email to the owner after 2 failures.
- **Alerts:**
  - Sentry alert rules: a new issue, and an error spike above 3× the weekly baseline. They email the owner.
  - Security alerts come from SQL events through the notification outbox, sent by email and listed in the back-office to admins and to `OWNER_ALERT_EMAIL`. The address is configuration, never committed.
- **Dashboards:** day-to-day debugging uses the built-in Supabase logs (API, Postgres, Auth, Edge Functions) and the container logs on the VPS (Docker `json-file` driver with rotation: 10 MB × 5 files per container). No paid log drain at this stage. It can be revisited if longer retention of technical logs becomes necessary.
- **Access:** only named maintainers have the Sentry, Supabase, VPS provider, uptime-monitor and Brevo accounts and SSH access to the VPS, each with MFA enabled. This is recorded in `SECURITY.md`.
- **Alternatives:**
  - Paid log drains (Supabase Team plan, Datadog): too costly for a prototype.
  - Self-hosted Loki or Grafana: goes against the low-maintenance goal.
  - No error tracking: phone crashes would stay invisible.

### 25. Self-hosted servers for the back-office

- **Servers:** each environment runs on its own Debian stable server. The data hosted there is minimal: no database and no files at rest except env files and logs.
  - **Staging:** a VM on the owner's homelab (Proxmox, Debian 13), behind the homelab's existing reverse proxy (Nginx Proxy Manager), which receives the router's ports 80/443, holds the Let's Encrypt certificate and forwards plain HTTP to the VM's Caddy. The VM's firewall accepts HTTP from that proxy only (including Docker's published ports, through the `DOCKER-USER` chain); SSH is reachable from the LAN only. The VM sits in its own VLAN or DMZ, so a compromise cannot reach the home network. If the home IP changes, the DNS record is updated through the registrar's dynamic DNS. A connection behind carrier-grade NAT cannot be used this way.
  - **Production:** a small VPS (2 vCPU, 2–4 GB RAM) in Switzerland or the EU, for example Infomaniak, Exoscale or Hetzner.
- **Compose stack** (`deploy/compose.yaml`), one per environment:
  - `caddy`: the only service publishing ports 80 and 443. It gets Let's Encrypt certificates automatically, redirects HTTP to HTTPS, adds HSTS, and reverse-proxies to `admin`. Behind another reverse proxy (staging), it serves plain HTTP only (`SITE_ADDRESS=http://…`) and keeps the headers and request IDs.
  - `admin`: the Next.js `output: "standalone"` image, listening on an internal network only. It runs as a non-root user with a read-only root filesystem, `no-new-privileges`, all capabilities dropped and a healthcheck on `/api/health`.
  - Staging and production run on separate servers, with separate env files and subdomains.
- **Images:** a multi-stage `apps/admin/Dockerfile` builds `node:<lts>-alpine` → standalone output, then a distroless or alpine runtime. CI lints it with hadolint and scans it with Trivy, failing on HIGH or CRITICAL findings that have a fix. Images are pushed to GHCR tagged with the git SHA and are public, like the code; no secrets are baked in. Dependabot updates the base images.
- **Deployment:** both paths end in the same `deploy.sh <env> <sha>`, which pulls the image, runs `docker compose up -d`, waits for the healthcheck and rolls back to the previous tag if it fails.
  - **Staging (pull):** a systemd timer on the VM checks every 5 minutes for a new `main` image in GHCR (the image records its commit in `APP_VERSION`) and deploys it. GitHub never connects to the homelab, and no deploy secret is stored in GitHub. A version that failed its healthcheck is not retried until a newer one is published.
  - **Production (push):** a GitHub Actions `deploy` job behind the protected `production` environment (manual approval). It connects over SSH as a dedicated `deploy` user whose key may only run the deploy script (forced command), with the key stored as an environment secret and a pinned host key in `known_hosts`.
- **Server hardening** (`docs/ops/vps.md`, scripted as `deploy/bootstrap.sh`):
  - SSH: keys only, no root login, no passwords
  - `ufw` allowing only 80 and 443, plus 22 (from the LAN only on the homelab VM), and fail2ban on SSH
  - `unattended-upgrades` for security updates, with a reboot window
  - the deploy user may run Docker only through `deploy.sh`
  - env files are owned by root with mode 600, and the Docker socket is never mounted into containers
  - the provider's account has MFA, and snapshot backups (the VPS provider's, or Proxmox's for the homelab VM) are enabled for a fast rebuild
- **Secrets:** server env files hold the Supabase service key (used only by staff-device server actions), the internal HMAC key, the Sentry DSN and `PUBLIC_BASE_URL`. They are never in the repo or the images. Rotation procedures are in `SECURITY.md`.
- **Why not Vercel:** the owner's choice to control hosting and learn operations, and Vercel's free plan excludes commercial use. **Why not self-host Supabase:** customer data then stays with a managed provider that handles backups, patches and point-in-time recovery, which keeps the riskiest operations off a first-time operator.

## Risks / Trade-offs

- [Self-reported game and training data enable cheating] → Validation modes per objective, witnessed mode for the prestigious milestones, plausibility limits, a review queue and revocation. The rewards are low-value (one drink), which limits the incentive.
- [The declared birthdate may be false, and alcohol rewards are age-restricted] → Redemption shows the computed age and an ID-check reminder, staff can refuse, and only an admin can change a birthdate.
- [The check-in screen goes offline] → Staff fall back to manual check-in from the scan screen. The display page auto-reloads and shows a clear "offline" state.
- [App Store review: account deletion, privacy labels, minimum functionality] → In-app account deletion is specified, privacy nutrition labels are prepared, and the app has substantial native features (scanner, scoring, push).
- [Yearly Expo SDK and store API-level upgrades are the main recurring maintenance] → Stay on the default Expo modules (no custom native code, NFC handled through URLs), and plan one upgrade window per year.
- [Supabase vendor lock-in] → It is plain Postgres with SQL migrations in the repo, so the data and logic are portable; Auth is the only part tightly bound to Supabase.
- [Timezone and past-midnight errors in visits, no-shows and expiry] → All computations go through SQL helpers (`visit_day(ts)`, `opening_window(day)`) tested with pgTAP around midnight and DST changes.
- [Bracket edge cases (odd team counts, withdrawals during the tournament)] → A pure engine with exhaustive unit tests. Staff can forfeit a team by entering a walkover result.
- [Outbox dispatch every minute adds up to ~60 s of delay] → This is acceptable for every notification in scope. Match-ready alerts also appear instantly through Realtime in the open app.
- [The CI pipeline and two environments are setup overhead for a small project] → They are set up once, and later releases mostly run from the pipeline.
- [Public code exposes the access rules] → Rules are enforced on the server, every function and policy has a negative test per role, CodeQL and secret scanning run on every pull request, and the anon key is public by design.
- [A secret is leaked in a commit] → Push protection and gitleaks block it. If one leaks anyway, rotate it at once (the procedure is in `SECURITY.md`); history rewriting is not enough on a public repo.
- [The email-code second factor is only as strong as the player's mailbox] → Accepted trade-off for customer friction. Players can enable TOTP, and staff and admins always use TOTP.
- [A shared tablet with PINs is weaker than personal MFA] → Admin-only enrollment after MFA, staff-only scope, a 60-second idle lock, PIN lockouts, instant revocation and per-action attribution in the audit log.
- [Brevo free tier: 300 emails/day, and a shared sender reputation can push mail to spam] → Fine for a prototype. Usage is monitored in the admin email-failure log, and the switch to a domain with SPF, DKIM and DMARC is planned.
- [The temporary subdomain in universal links and stickers] → Stickers are printed only after the domain switch, and the scanner accepts both hosts during the transition.
- [A self-operated VPS is a new attack surface and an operational burden for a first project] → The VPS holds no database and no customer data at rest, only the stateless admin app and its env file. Hardening follows a checklist, security updates are automatic, images are scanned, and the external uptime monitor and Sentry detect failures. The server can be rebuilt from the repo and the env file in under an hour.
- [The staging server depends on the owner's home connection and power, and exposes the home IP] → It is staging only, so outages affect tests, not the club. Only 80/443 are forwarded, the VM is isolated from the home network, and production runs on a VPS.
- [A single VPS is a single point of failure for the back-office] → The players' mobile app talks to Supabase directly and keeps working. Only staff screens and the check-in display depend on the VPS, and staff can fall back to manual check-in later. A rebuild runbook is in `docs/ops/vps.md`.
- [A third-party error tracker receives production data] → EU region, no PII by configuration and a tested redaction step, IP storage off, 30-day retention, and a mention in the privacy policy.
- [Short retention of the platforms' technical logs (1 hour to 7 days) limits investigation after the fact] → Errors are kept 30 days in Sentry, and security-relevant events go to the audit log for 2 years. A paid log drain can be added later if needed.
- [Free tiers (Sentry 5k errors/month, uptime monitor) can be exceeded] → Low trace sampling and rate-limited error reporting; an alert when the quota is near.
- [The 80% coverage gate can push toward low-value tests] → Reviews focus on behavior-driven tests derived from the spec scenarios, and the thresholds apply per package rather than per file.

## Migration Plan

This is a greenfield deployment, so no data migrates from the physical cards; existing card holders sign up afresh. At the admin's discretion, staff can grant a "founding member" reward manually.

1. Create the public GitHub repository with the rulesets and security features of decision 20. Create the Supabase staging and production projects, the Brevo account with a verified sender, and the Turnstile site keys. Configure Auth (French and English templates, Brevo SMTP, CAPTCHA, MFA TOTP enabled, session limits), and set the Vault secrets for the HMAC keys.
2. Apply migrations and seed data (levels, 50 objectives, rewards, resources, parameters, exercises) to staging, then to production.
3. Provision and harden the servers (the homelab VM for staging, the VPS for production), point the subdomains to them, and deploy the admin stack. Create the first admin account through a one-off SQL promotion, and have that admin enroll their authenticator at once.
4. Register the bar display device and enroll the bar tablet as a staff device. Use temporary printed QR codes until the domain switch, then print the final stickers and NFC tags.
5. Run an internal beta (TestFlight and a Play internal track) with staff and about 20 regulars for 2–4 weeks.
6. Submit to the stores and launch, aligned with the club's J-30 to J+30 marketing window.

**Rollback:**
- Mobile: roll back the EAS Update channel to the previous update.
- Admin: redeploy the previous image tag (`deploy.sh <tag>`); images are kept in GHCR.
- Database: migrations only move forward. A faulty migration is fixed with a corrective migration, and production backups or point-in-time recovery serve as a last resort.

## Open Questions

- **Supabase region:** Zurich if offered on the chosen plan, otherwise Frankfurt (EU). This only affects project setup.
- **Final domain:** not needed for the prototype; when it arrives, follow `docs/ops/domain-switch.md` (decision 22).
- **Real table count and capacities:** the seed uses 6 tables × 4 seats, and the admin can edit this at any time.
- **Final brand assets:** logo, icon and splash screen. The design uses placeholders until the visual identity is finalized.
- **Legal texts:** the terms of use and privacy policy (nLPD) must be supplied or reviewed by the club before the store submission.
