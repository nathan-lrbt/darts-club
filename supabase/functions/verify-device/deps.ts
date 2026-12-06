import { createClient } from '@supabase/supabase-js';
import { createErrorReporter } from '../_shared/errors.ts';
import { createCaptchaVerifier } from './captcha.ts';
import { createMailer } from './email.ts';
import type { Claims, Deps } from './handler.ts';

type Env = { get(name: string): string | undefined };

/** Real dependencies, from the function's environment. */
export function createDeps(env: Env, fetchImpl: typeof fetch = fetch): Deps {
  const url = env.get('SUPABASE_URL')!;
  const serviceKey = env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const anonKey = env.get('SUPABASE_ANON_KEY')!;
  const options = {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchImpl },
  };
  const service = createClient(url, serviceKey, options);
  const verifier = createClient(url, anonKey, options);
  const encoder = new TextEncoder();
  const ipKey = crypto.subtle.importKey(
    'raw',
    encoder.encode(serviceKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  return {
    async getClaims(jwt) {
      // Verifies the signature (JWKS) and expiry; returns null for any invalid token.
      const { data, error } = await verifier.auth.getClaims(jwt);
      return error || !data ? null : (data.claims as unknown as Claims);
    },
    async rpc(fn, args) {
      const { data, error } = await service.rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return data;
    },
    verifyCaptcha: createCaptchaVerifier(
      {
        secretKey: env.get('TURNSTILE_SECRET_KEY'),
        disabled: env.get('TURNSTILE_DISABLED') === 'true',
      },
      fetchImpl,
    ),
    sendCodeEmail: createMailer(
      {
        brevoApiKey: env.get('BREVO_API_KEY'),
        mailpitUrl: env.get('MAILPIT_URL'),
        fromEmail: env.get('MAIL_FROM_EMAIL') ?? 'no-reply@example.test',
        fromName: env.get('MAIL_FROM_NAME') ?? '1205 DART CLUB',
      },
      fetchImpl,
    ),
    // IP addresses are personal data: rate-limit keys hold a keyed hash only.
    async hashIp(ip) {
      const sig = await crypto.subtle.sign('HMAC', await ipKey, encoder.encode(ip));
      return Array.from(new Uint8Array(sig).slice(0, 16), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
    },
    log(message, details) {
      console.error(JSON.stringify({ level: 'error', message, ...details }));
    },
    reportError: createErrorReporter('verify-device', env),
    testErrors: env.get('APP_ENV') === 'staging',
  };
}
