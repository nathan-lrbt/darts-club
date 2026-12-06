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
