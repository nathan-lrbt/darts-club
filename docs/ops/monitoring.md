# Health checks and uptime monitoring

Two public endpoints say whether the club's services answer (task 15.7, design decision 24).
Neither needs an account, and both answer **only** a status and a version: never an error
message, a host name or a timing.

| Endpoint                                            | Checks                                     | Healthy                                 | Unhealthy                               |
| --------------------------------------------------- | ------------------------------------------ | --------------------------------------- | --------------------------------------- |
| `https://<back-office host>/api/health`             | the back-office container is up            | `200 {"status":"ok","version":"<sha>"}` | no answer (container down, Caddy error) |
| `https://<project>.supabase.co/functions/v1/health` | the database answers `select 1` within 5 s | `200 {"status":"ok","version":…}`       | `503 {"status":"error","version":…}`    |

## Deploying the `health` function (per Supabase project)

```bash
pnpm exec supabase functions deploy health --remote=<project ref> --yes
```

`supabase/config.jsonc` turns off the JWT check for this function only (`verify_jwt: false`),
so the monitor can call it without a key. Optionally set its version once per release:
`pnpm exec supabase secrets set APP_VERSION=<sha> --remote=<project ref> --yes` (otherwise it
answers `"dev"`).

Check: `curl -i https://<project>.supabase.co/functions/v1/health` answers 200 with exactly
the two fields above.

## Uptime monitor (free plan)

Use a free external monitor (UptimeRobot or Better Stack), on an account with MFA, listed in
`SECURITY.md`:

1. Add an **HTTP(S)** monitor for each endpoint of each environment (staging and production:
   four monitors), checked **every 5 minutes**.
2. Alert by **email to the owner** after **2 consecutive failures**.
3. Expect status 200. If the plan allows a keyword check, also require `"status":"ok"` in the
   body.

**Verify** that a failure raises an alert:

- back-office (staging): `sudo docker stop dartclub-staging-admin-1` until the alert email
  arrives, then `sudo docker start dartclub-staging-admin-1` (the alert resolves itself)
- function (local): `pnpm exec supabase functions serve health`, call
  `http://127.0.0.1:54321/functions/v1/health` (200), then stop only the database with
  `docker stop supabase_db_darts-club` and call it again (503). Restart it with
  `docker start supabase_db_darts-club`.

Record the check in the pull request or issue that tracks task 15.7.

## Error tracking for the Edge Functions

`health` and `verify-device` send unexpected errors to the **dartclub-functions** Sentry
project (`supabase/functions/_shared/errors.ts`), after the same redaction as the apps: no
user, IP address, request, headers or body, and emails, tokens and codes are scrubbed from
messages. Without `SENTRY_DSN` nothing is sent (local stack). Set once per Supabase project
(Edge Functions → Secrets, or the CLI):

| Secret        | Value                                               |
| ------------- | --------------------------------------------------- |
| `SENTRY_DSN`  | the dartclub-functions DSN                          |
| `APP_ENV`     | `staging` or `production` (the Sentry environment)  |
| `APP_VERSION` | optional: the release, as for `health` (else `dev`) |

Secrets apply on the next invocation; no redeploy is needed for them, but the functions must be
deployed once with this code.

`supabase/functions/_shared/redact.ts` is a copy of `packages/shared/src/logging/redact.ts`
(the functions are deployed alone, so they cannot import the package). A test fails when the
two differ: after changing the shared file, copy it again.

## Test errors (staging only, task 1.13)

Each app can fail on purpose on staging, to check that errors reach Sentry redacted. Every
test message contains `test@example.test`, which must arrive as `[REDACTED]`.

- **Back-office:** signed in as staff, open `https://staging.<domain>/api/debug/error`. The
  page fails; the error reaches dartclub-admin. Anywhere other than staging it answers 404.
- **App and functions:** in a staging build, Account → "Send a test error (staging)". It sends
  one error from the app (dartclub-mobile) and makes `verify-device` fail on purpose
  (dartclub-functions, which needs `APP_ENV=staging` in the function secrets).

In each event check: environment `staging`, a release, readable stack frames (source maps,
for the app), no user other than an ID, and no IP address, email or request body.
