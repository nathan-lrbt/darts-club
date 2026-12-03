# Security policy

## Reporting a vulnerability

**Please do not report security issues in public issues, discussions or pull requests.**

Use GitHub's private vulnerability reporting instead:
**Security** tab → **Report a vulnerability**
(<https://github.com/nathan-lrbt/darts-club/security/advisories/new>).

Please include the affected component (mobile app, back-office, database, server
functions, infrastructure), steps to reproduce and the impact you observed. We aim to
acknowledge reports within 5 working days. Please give us reasonable time to fix the
issue before any public disclosure.

Only test against environments and accounts you own. Never access, modify or exfiltrate
other people's data, and do not run denial-of-service or automated high-volume tests
against the club's environments.

## Supported versions

Only the latest release of the mobile app and the currently deployed back-office are
supported.

## How the project protects secrets

- Secrets are **never** committed. Configuration uses environment variables; the
  repository contains only `.env.example` files with placeholder values.
- GitHub secret scanning with push protection and a `gitleaks` CI check block
  accidental commits of credentials.
- Deployment secrets live in GitHub Environments (`staging`, `production`) and in
  root-only env files on the server (`chmod 600`).

## If a secret leaks

Rewriting git history is **not** enough on a public repository: assume the secret is
compromised and rotate it immediately.

| Secret                             | Where to rotate                                  | Then update                                                         |
| ---------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------- |
| Supabase service-role / secret key | Supabase dashboard → Project settings → API keys | server env files, GitHub Environment secrets, Edge Function secrets |
| Supabase access token (CI)         | Supabase account → Access tokens                 | GitHub Environment secrets                                          |
| QR/check-in HMAC keys              | generate a new random 32-byte key                | Supabase Vault                                                      |
| Internal staff-device HMAC key     | generate a new random 32-byte key                | server env files and Supabase Vault (together)                      |
| Brevo SMTP / API key               | Brevo → SMTP & API                               | Supabase Auth SMTP settings, Edge Function secrets                  |
| Cloudflare Turnstile secret        | Cloudflare → Turnstile                           | Supabase Auth CAPTCHA settings, Edge Function secrets               |
| Sentry auth token (source maps)    | Sentry → Auth tokens                             | GitHub / EAS secrets                                                |
| CI deploy SSH key                  | generate a new key pair on a trusted machine     | server `authorized_keys`, GitHub Environment secrets                |
| Expo / store credentials           | Expo, App Store Connect, Google Play Console     | EAS credentials                                                     |

After rotating, check the audit and security log and the provider dashboards for any use
of the old secret, and record the incident.

## Accounts and access

Every maintainer account on the services used by the project (GitHub, Supabase, VPS
provider, Brevo, Cloudflare, Sentry, uptime monitor, Expo, app stores) must have
multi-factor authentication enabled. Access is limited to named maintainers.
