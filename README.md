# darts-club

App for **1205 DART CLUB**, a darts club in Geneva: a loyalty program built around darts
objectives, lane and table bookings, training and tournaments.

- `apps/mobile`: player app (Expo / React Native, iOS and Android)
- `apps/admin`: back-office for staff and admins (Next.js), shipped as a Docker image
- `packages/shared`: shared domain logic, translations and theme
- `supabase/`: database migrations, access policies, Edge Functions and tests
- `deploy/`: server bootstrap, Compose stack and deploy scripts
- `openspec/`: specifications and plan (start with `openspec/changes/create-dart-club-app/`)

## Prerequisites

| Tool    | Version | Used for                                                                                            |
| ------- | ------- | --------------------------------------------------------------------------------------------------- |
| Node.js | 24      | everything (`.nvmrc`)                                                                               |
| pnpm    | 10      | `corepack enable` picks the version from `package.json` (Node 25+: `npm install -g corepack` first) |
| Docker  | recent  | the local Supabase stack                                                                            |
| Deno    | 2       | Edge Function tests only (`pnpm functions:test`)                                                    |
| Expo Go | latest  | on a phone, to open the app (same Wi-Fi as your computer)                                           |

The Supabase CLI comes with `pnpm install`; call it as `pnpm exec supabase`.

## Local setup

```bash
git clone <this repository> && cd darts-club
corepack enable          # Node 25+ no longer ships corepack: npm install -g corepack
pnpm install
pnpm db:start            # local Supabase; the first start downloads images
pnpm db:reset            # applies every migration and the default catalog
cp apps/admin/.env.example apps/admin/.env.local
cp apps/mobile/.env.example apps/mobile/.env.local
```

Fill in the two `.env.local` files as described in [docs/demo.md](docs/demo.md), section 2
(the keys come from `pnpm exec supabase status`). Then:

```bash
pnpm --filter @dartclub/admin dev      # back-office on http://localhost:3000
pnpm --filter @dartclub/mobile start   # scan the QR code with Expo Go
```

Emails (sign-up and new-device codes) land in the local inbox at http://127.0.0.1:54324;
the CAPTCHA is off locally. [docs/demo.md](docs/demo.md) walks through a full demo: first
admin, bar screen, staff tablet, rewards.

## Everyday commands

| Command                                  | What it does                                             |
| ---------------------------------------- | -------------------------------------------------------- |
| `pnpm lint`                              | ESLint on the whole repository                           |
| `pnpm format`                            | Prettier (`pnpm format:check` in CI)                     |
| `pnpm typecheck`                         | TypeScript in every package                              |
| `pnpm test`                              | unit tests (Vitest, Jest for the app)                    |
| `pnpm test:coverage`                     | unit tests with the coverage gate                        |
| `pnpm db:test`                           | database tests (pgTAP), local stack running              |
| `pnpm db:test-coverage`                  | fails if a database function or policy has no pgTAP test |
| `pnpm functions:test`                    | Edge Functions: lint, type check, tests and coverage     |
| `pnpm --filter @dartclub/admin test:e2e` | back-office end-to-end tests (Playwright)                |
| `pnpm db:reset`                          | rebuilds the local database (wipes local data)           |

## Environments

| Environment | Database and Auth                 | Back-office                                    | App                 |
| ----------- | --------------------------------- | ---------------------------------------------- | ------------------- |
| local       | Supabase in Docker (`db:start`)   | `next dev` on port 3000                        | Expo Go             |
| staging     | hosted Supabase project (staging) | homelab VM, deployed automatically from `main` | EAS `preview` build |
| production  | hosted Supabase project (prod)    | VPS, deployed by hand with approval            | store builds        |

Servers, DNS and HTTPS: [docs/ops/vps.md](docs/ops/vps.md). Deploys and rollback:
[docs/ops/deploy.md](docs/ops/deploy.md). Health checks and alerts:
[docs/ops/monitoring.md](docs/ops/monitoring.md). Bot protection (Turnstile):
[docs/ops/turnstile.md](docs/ops/turnstile.md). Auth settings of a hosted project (hooks, email, rules, URLs):
[docs/ops/supabase-auth.md](docs/ops/supabase-auth.md).

## Configuration and secrets (names only)

Real values never go into the repository. Local values live in `.env.local` files (ignored
by git); each folder has a `.env.example`.

| Where                                  | Name                                                                                                                                                                                           | Secret?                 |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `apps/admin/.env.local`, server `.env` | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `APP_ENV`, `SENTRY_DSN`, `TURNSTILE_SITE_KEY`                                                                                                      | no                      |
|                                        | `STAFF_DEVICE_HMAC_KEY` (copy of the database's Vault secret)                                                                                                                                  | **yes**                 |
| server `.env` only                     | `SITE_ADDRESS`, `PUBLIC_BASE_URL`                                                                                                                                                              | no                      |
| `apps/mobile/.env.local`, EAS          | `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `EXPO_PUBLIC_SENTRY_DSN`, `EXPO_PUBLIC_KNOWN_LINK_HOSTS`, `EXPO_PUBLIC_TURNSTILE_SITE_KEY`, `EXPO_PUBLIC_TURNSTILE_ORIGIN` | no (inlined in the app) |
| Supabase Edge Function secrets         | `BREVO_API_KEY`, `TURNSTILE_SECRET_KEY`, `SENTRY_DSN`, `APP_ENV`, `APP_VERSION`                                                                                                                | **yes**                 |
|                                        | `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME`, `APP_VERSION`                                                                                                                                             | no                      |
| GitHub Actions, variables              | `ADMIN_SENTRY_DSN`; environment `production`: `DEPLOY_HOST`, `DEPLOY_KNOWN_HOSTS`, `SITE_URL`                                                                                                  | no                      |
| GitHub Actions, secrets                | environment `production`: `DEPLOY_SSH_KEY`; `SENTRY_AUTH_TOKEN` for source maps (task 1.13)                                                                                                    | **yes**                 |

`EXPO_PUBLIC_*` and `NEXT_PUBLIC_*` values end up in what users download: only public values
belong there. The service-role key is used only inside Supabase (Edge Functions read it from
the platform) and never appears in an app, an env file or a log.

## Releasing

| What                 | How                                                                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------------------- |
| Database migrations  | `pnpm exec supabase db push --remote --dry-run`, check the list, then `--remote --yes`                     |
| Edge Functions       | `pnpm exec supabase functions deploy <name> --remote=<project ref> --yes`                                  |
| Back-office, staging | merge to `main`: CI publishes `ghcr.io/<owner>/darts-club-admin:<sha>`, the VM deploys it within 5 minutes |
| Back-office, prod    | GitHub → Actions → **Deploy production** → run on `main`, then approve                                     |
| Mobile app           | EAS builds (task P.1 adds the `preview` profile)                                                           |

Push migrations before deploying code that needs them.

## Contributing

- **One branch and one pull request per task.** CI must pass; it runs lint, format, type
  checks, unit tests, pgTAP, Edge Function tests, Playwright, CodeQL, dependency review,
  gitleaks, hadolint and an image scan (Trivy).
- **Coverage:** at least 80% lines, branches, functions and statements in every package and
  for the Edge Functions. Every database function and RLS policy has a pgTAP test
  (`pnpm db:test-coverage`). Thresholds are not lowered and files are not excluded to pass.
- **Security rules:**
  - Access is enforced in the database (RLS and `security definer` functions with
    `search_path = ''`), never only in the UI. New tables enable RLS in the same migration.
  - No secrets, personal data, real addresses or project identifiers in the repository,
    issues or logs. gitleaks runs on every pull request.
  - Player data stays in the EU (Supabase and Sentry in EU regions).
  - Shell scripts pass shellcheck; workflows have least-privilege `permissions`.

## Licence and brand

The code is released under the [MIT License](LICENSE). The **1205 DART CLUB** name, logo
and brand assets are **not** covered by this licence; see [NOTICE](NOTICE).

## Security

Please report vulnerabilities privately; see [SECURITY.md](SECURITY.md).
