# Bot protection (Cloudflare Turnstile)

Sign-up, sign-in (including re-authentication), password reset and new-device code
requests carry a single-use Turnstile token (account-security "Bot protection", design
decision 19). Supabase Auth checks it for its own endpoints, and `verify-device` for code
requests. Locally CAPTCHA is off: leave every Turnstile setting empty.

## 1. Create the widget (once per environment)

Cloudflare dashboard → Turnstile → **Add widget**:

- Name: `dartclub-staging` (or `dartclub-production`)
- Hostnames: the environment's host, e.g. `staging.<domain>`
- Widget mode: **Managed**

It gives a **site key** (public) and a **secret key** (keep it secret).

## 2. Turn it on

| Where                                                                         | Setting                                                                                            |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Supabase → Authentication → Attack Protection → **Enable CAPTCHA protection** | provider **Turnstile**, the **secret key**                                                         |
| Supabase → Edge Functions → Secrets                                           | `TURNSTILE_SECRET_KEY` = the secret key (for `verify-device`)                                      |
| Server `.env` (`/opt/dartclub/<env>/.env`)                                    | `TURNSTILE_SITE_KEY` = the site key; then re-deploy (or wait for the next image)                   |
| App build (EAS environment variables)                                         | `EXPO_PUBLIC_TURNSTILE_SITE_KEY` = the site key, `EXPO_PUBLIC_TURNSTILE_ORIGIN` = `https://<host>` |

`EXPO_PUBLIC_TURNSTILE_ORIGIN` must be one of the widget's hostnames: the app loads the
widget page as if it came from there. The back-office's Content Security Policy allows
`challenges.cloudflare.com` only when `TURNSTILE_SITE_KEY` is set.

Turn Auth's CAPTCHA on **after** the back-office and an app build with the site key are
out: from that moment, a client without tokens can no longer sign in.

## 3. Check (task 4.4)

1. A request without a token is refused (replace the project ref and the publishable key):

   ```bash
   curl -s -X POST "https://<project ref>.supabase.co/auth/v1/token?grant_type=password" \
     -H "apikey: <publishable key>" -H "Content-Type: application/json" \
     -d '{"email":"nobody@example.test","password":"x"}'
   ```

   Expected: `"error_code":"captcha_failed"`, not `invalid_credentials`.

2. The back-office sign-in still works: the widget stays invisible, or asks for one click.
3. The app (preview build): sign-up, sign-in, password reset and a new-device code all work.
