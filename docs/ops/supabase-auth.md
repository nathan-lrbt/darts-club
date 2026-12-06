# Supabase Auth settings (staging and production)

`supabase/config.jsonc` sets Auth for the **local** stack only. `supabase db push` sends
migrations, never these settings: each hosted project is set by hand in its dashboard, once,
from this list (task 3.4 for staging, 16.x for production). Keys and passwords go only into
the dashboard fields, never into the repository.

## 1. Hooks (required: without them nobody can read their own data)

Authentication → **Hooks** → add each as type **Postgres**:

| Hook                                | Schema | Function                   | Why                                                                                                 |
| ----------------------------------- | ------ | -------------------------- | --------------------------------------------------------------------------------------------------- |
| Before User Created                 | `app`  | `before_user_created`      | refuses sign-ups without accepted terms and privacy policy, or under the minimum age                |
| Customize Access Token (JWT) Claims | `app`  | `custom_access_token_hook` | adds `app_status` to the token; every read rule requires `app_status = active` (otherwise HTTP 406) |

After enabling the token hook, existing sessions only get the claim with their next token:
sign out and in again.

## 2. Email (Brevo)

Brevo: the sending domain authenticated (SPF, DKIM, DMARC records in the domain's DNS), the
sender address verified, and **Security → Authorized IPs** turned off: Supabase sends from
addresses that change, so with it on every email fails with `525 5.7.1 Unauthorized IP
address`.

Authentication → Emails → **SMTP Settings** → custom SMTP:

| Field                         | Value                                             |
| ----------------------------- | ------------------------------------------------- |
| Sender email / name           | the verified sender, `1205 DART CLUB`             |
| Host / port                   | `smtp-relay.brevo.com` / `587`                    |
| Username / password           | the **SMTP login** and an **SMTP key** from Brevo |
| Minimum interval between mail | `60` seconds                                      |

Authentication → Emails → **Templates** (paste the whole file over the body):

| Template             | Subject                                               | File                                   |
| -------------------- | ----------------------------------------------------- | -------------------------------------- |
| Confirm signup       | `Confirmez votre adresse e-mail / Confirm your email` | `supabase/templates/confirmation.html` |
| Reset password       | `Réinitialisation du mot de passe / Password reset`   | `supabase/templates/recovery.html`     |
| Change email address | `Changement d'adresse e-mail / Email change`          | `supabase/templates/email_change.html` |

Edge Functions → **Secrets** (new-device codes, sent by `verify-device` through Brevo's API):
`BREVO_API_KEY` (a separate API key per environment), `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME`.
`verify-device` also needs `TURNSTILE_SECRET_KEY` ([turnstile.md](turnstile.md)): it fails
closed, so until that secret is set every new-device code request is refused with "the
anti-bot check failed". Only the local stack turns the check off (`TURNSTILE_DISABLED`).

## 3. Sign-in rules

| Where                           | Setting                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------ |
| Sign In / Providers → Email     | provider on, **Confirm email** on, **Secure email change** on (both addresses) |
|                                 | **Secure password change** on, current password required                       |
|                                 | email OTP length `6`, expiry `3600` seconds                                    |
| Sign In / Providers → Passwords | minimum length `10`                                                            |
| Attack Protection               | **leaked-password protection** on (Pro plan)                                   |
|                                 | CAPTCHA (Turnstile): see [turnstile.md](turnstile.md), turned on last          |
| Sessions                        | **inactivity timeout** `720h` (30 days) (Pro plan)                             |
| Multi-Factor                    | **TOTP** enabled; phone off                                                    |

Staging is on the Free plan: leaked-password protection and the inactivity timeout are set on
production only.

## 4. URLs

Authentication → **URL Configuration**:

- Site URL: `https://<environment host>/email-confirmed`: the page an email-change link
  opens (in French and English, no sign-in). It is the only Auth email with a link; the
  others send codes.
- Redirect URLs: `https://staging.<domain>/**`, `https://<production host>/**`,
  `dartclub1205://**`, `http://127.0.0.1:3000/**`

## 5. Check

With an app pointed at the environment and a real inbox:

1. Sign-up: the confirmation email arrives in the account's language, its code confirms the
   address, and Home shows the profile and progression.
2. Sign-in on a new device: the device-code email arrives and its code opens the app.
3. Password reset: the email arrives, its code sets a new password that then works.
4. Email change: both addresses receive the link; after both are opened the new address
   shows.
5. One email's full headers show SPF, DKIM and DMARC **pass**.

If an email does not arrive: Authentication → Logs (Auth emails), Edge Functions →
`verify-device` → Logs (device codes), and Brevo → Transactional → Logs.
