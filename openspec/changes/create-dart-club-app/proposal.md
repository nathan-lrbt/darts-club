# Proposal

## Why

1205 DART CLUB (Plainpalais, Geneva — 7 electronic lanes, 3 traditional lanes, tables, 3 tournaments/week) wants to replace a physical loyalty card with a real mobile app that gives players a reason to come back: a progression system built around darts objectives, self-service booking, training tools and tournaments. The app must run with minimal staff involvement (staff are busy serving) and minimal technical maintenance (no in-house developer).

## What Changes

This is a greenfield project. It introduces:

- A **mobile app** (iOS + Android, Expo/React Native) for players, available in French and English, with personal accounts based on email + password.
- A **web back-office** (Next.js) for staff and admins, plus a **check-in display page** for a screen at the bar.
- A **managed backend** (Supabase: Auth, Postgres with row-level security, Edge Functions, scheduled jobs).
- **Three roles**: player, staff (daily operations) and admin (configuration).
- **Account security**:
  - mandatory authenticator app (TOTP) for staff and admins
  - email code on every new device for players, with an optional authenticator
  - 30-day rolling player sessions and re-authentication for sensitive actions
  - invisible CAPTCHA and rate limits
  - a shared bar tablet enrolled by an admin, where staff act with a personal PIN
- A **loyalty program** with no points. Levels, objectives, thresholds and rewards are fully managed by the admin. The default is 5 levels × 10 objectives (Rookie, Challenger, Player, Pro, Legend). Each objective has a validation mode set by the admin (automatic, self-declared, witnessed by a peer, or staff). This keeps staff work mostly limited to redeeming rewards.
- **Rewards** unlocked by levels and objectives, redeemed when staff scan the player's QR code, with Swiss alcohol age rules enforced (fermented drinks 16+, distilled drinks 18+).
- **Venue check-in**: a rotating QR code on a screen counts visits, and static QR/NFC codes on each lane and table start a scored game on that resource.
- **In-app scoring** for games (a turn-by-turn scoreboard for traditional lanes, final results entered by the player for electronic lanes), which feeds objectives automatically.
- **Bookings** for electronic lanes, traditional lanes and tables. Bookings are free and paid on site, with cancellation windows and no-show tracking; staff get a calendar and can block resources.
- **Training**: four modules (Precision, Doubles & checkouts, Scoring, Daily/weekly challenge), with results entered by the player, personal stats and records.
- **Tournaments**: the admin creates them, teams of 2 register (partner account or guest), with full brackets (main bracket from the round of 16 up to the final plus a 3rd-place match, and a consolation bracket) and results entered in the back-office.
- **Notifications**: transactional emails plus basic push notifications (reminders, unlocks, witness requests, broadcasts).
- **Club news & challenges** published by the admin.
- Nearly every business parameter (slot grid, durations, opening hours, cancellation cutoff, no-show threshold, minimum age, unlock thresholds, objective definitions, rewards, resources, tournament formats) can be **edited by the admin**, with sensible defaults.
- **Compliance with the Swiss nLPD and the GDPR**: consent, data export, account deletion.

- **Engineering practices**:
  - the code is public on GitHub under the MIT licence; the 1205 DART CLUB name and logo are not licensed
  - CI blocks a change when any TypeScript package has less than 80% test coverage, or when a database function has no test
  - security scanning, protected `main` branch, and no secrets in the repository
- **Observability**: tamper-evident audit log, Sentry error and crash tracking without personal data, uptime monitoring, email alerts, and defined log retention.
- **Temporary domain** during the prototype: subdomains of the project owner's existing domain (e.g. `staging.` and `app.`), switchable to the club's own domain through configuration once it is bought.

Out of scope: integration with the Connection Darts machines, online payment, leaderboards between players, advanced statistics, segmented or personalized notifications (all planned for a V2).

## Capabilities

### New Capabilities

- `user-accounts`: sign-up/sign-in by email, email verification, password reset, profile, birthdate and age gating, language preference, personal QR code, data export and account deletion.
- `account-security`: authenticator for staff and admins, new-device email codes and optional authenticator for players, sessions, re-authentication, CAPTCHA, rate limits, enrolled staff devices and PINs, security event log.
- `access-control`: the player, staff and admin roles, their permissions, and how roles are assigned.
- `venue-configuration`: lanes, tables, opening hours, closures and every parameter the admin can edit (with default values).
- `venue-check-in`: the rotating check-in QR code, static QR/NFC codes per resource, visit counting and arrival on a booking.
- `game-scoring`: in-app scoring of games on traditional lanes, entry of electronic lane results, derived statistics and plausibility limits.
- `loyalty-progression`: admin-managed levels (add, remove, reorder, thresholds), objectives, counters and progress, validation modes (automatic, self-declared, witnessed, staff), level unlocking, revocation.
- `loyalty-rewards`: the reward catalog, granting rewards on unlocks, the player's wallet, alcohol age categories, expiry and redemption by staff.
- `bookings`: availability, creating, modifying and cancelling bookings, no-shows, the staff calendar and resource blocks.
- `training`: training modules, recording sessions, personal statistics, records and the periodic challenge.
- `tournaments`: creating tournaments, registering teams, bracket generation (main and consolation), entering results, and how this feeds objectives.
- `notifications`: transactional emails, push notifications, notification preferences, broadcasts by the admin.
- `club-news`: news and club challenges published by the admin and shown on the app's home screen.
- `observability`: append-only, hash-chained audit and security log, retention, redacted structured logs, error and crash tracking, uptime monitoring and alerts.
- `admin-console`: the web back-office (member lookup, staff QR scan workflow, dashboard of attendance and loyalty statistics, audit log).
- `app-localization`: French and English interface, choice of language and translatable content.

### Modified Capabilities

None. The project has no existing specs.

## Impact

- **New code**: a monorepo with `apps/mobile` (Expo), `apps/admin` (Next.js, including the check-in display page), `supabase/` (migrations, RLS policies, Edge Functions, seed data with the 50 objectives) and `packages/shared` (types, validation, i18n strings, scoring logic).
- **External services**:
  - Supabase (hosted)
  - Expo EAS (builds and over-the-air updates) and the Expo Push service
  - Brevo free tier for email, with the temporary subdomain authenticated as the sender domain
  - Cloudflare Turnstile (CAPTCHA)
  - Sentry (free tier, EU region) for error and crash tracking, and a free uptime monitor
  - a VPS in Switzerland or the EU (≈ €5–10/month) for production and a VM on the owner's homelab for staging, running the admin app in Docker Compose behind Caddy (automatic HTTPS), with images published to the GitHub Container Registry
  - GitHub (public repository, Actions, Dependabot, CodeQL, secret scanning)
  - an Apple Developer account (≈ USD 99/year) and a Google Play account (USD 25 one-time)
- **Repository hygiene**: the planning source `projet_bar_flechettes.md` holds business financials and supplier contacts, so it stays out of the public repository.
- **Operations**: one screen or tablet at the bar for the check-in QR code, QR/NFC stickers on the 10 lanes and the tables, and a tablet or phone for staff scanning.
- **Server operations**: the project owner runs the servers (hardening, updates, container deployments). The database and its backups stay on managed Supabase.
- **Domain switch later**: moving to the club's domain means changing configuration, adding email DNS records and making a new store build. QR stickers should be printed only once the domain is final, although old stickers keep working.
- **Legal**: terms of use and a privacy policy (nLPD), handling of minors (16+) for alcohol rewards.
