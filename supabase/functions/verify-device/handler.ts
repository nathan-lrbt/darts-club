/**
 * verify-device: second step of a player's sign-in on a new device (tasks 4.2/4.3;
 * account-security "Player new-device email verification"; design decision 17).
 *
 * POST { action: 'trust', token?, label? }  -> trusted-device fast path; a session
 *                                              opened with an email code also passes
 * POST { action: 'request', captchaToken }   -> emails a 6-digit code
 * POST { action: 'reauth', captchaToken }    -> emails a code even if the session is
 *                                              verified (re-authentication, task 4.6)
 * POST { action: 'verify', code, label? }    -> checks it, returns a trust token
 * POST { action: 'test_error' }              -> staging only: fails on purpose, to check
 *                                              error tracking (task 1.13)
 *
 * The user and session come only from the verified JWT. Codes, attempts and trust
 * live in SQL (service-only functions); this layer adds CAPTCHA, per-IP limits and
 * the email.
 */

export type Language = 'fr' | 'en';

export interface Claims {
  sub: string;
  session_id: string;
  aal?: string;
  amr?: { method: string; timestamp?: number }[];
}

/** Sign-in methods that already proved access to the mailbox (email one-time codes and links). */
const EMAIL_PROOF_METHODS = new Set(['otp', 'recovery', 'magiclink', 'email/signup']);

export interface Deps {
  getClaims(jwt: string): Promise<Claims | null>;
  rpc(fn: string, args: Record<string, unknown>): Promise<unknown>;
  verifyCaptcha(token: string | undefined, ip: string | null): Promise<boolean>;
  sendCodeEmail(to: string, code: string, language: Language): Promise<void>;
  hashIp(ip: string): Promise<string>;
  log(message: string, details?: Record<string, unknown>): void;
  /** Sends an unexpected error to error tracking (redacted; no-op without a DSN). */
  reportError(error: unknown): void;
  /** Staging only: the `test_error` action raises an error on purpose. */
  testErrors: boolean;
}

const MAX_BODY_BYTES = 2048;
const IP_LIMIT = { max: 30, windowSeconds: 600 };
const USER_LIMIT = { max: 30, windowSeconds: 600 };

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const ERROR_STATUS: Record<string, number> = {
  invalid_session: 401,
  rate_limited: 429,
  too_many_attempts: 429,
};

/** Client IP as seen by the platform proxy (Cloudflare header first). */
export function clientIp(req: Request): string | null {
  const cf = req.headers.get('cf-connecting-ip');
  if (cf) return cf.trim();
  const forwarded = req.headers.get('x-forwarded-for');
  return forwarded ? forwarded.split(',')[0]!.trim() || null : null;
}

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return null;
  try {
    const body: unknown = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const str = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.length <= max ? value : undefined;

export function createHandler(deps: Deps): (req: Request) => Promise<Response> {
  const limit = (key: string, l: { max: number; windowSeconds: number }) =>
    deps.rpc('service_rate_limit', {
      p_key: key,
      p_max: l.max,
      p_window_seconds: l.windowSeconds,
    }) as Promise<boolean>;

  return async (req) => {
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    try {
      const auth = req.headers.get('authorization') ?? '';
      const jwt = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      const claims = jwt ? await deps.getClaims(jwt) : null;
      if (!claims?.sub || !claims.session_id) return json(401, { error: 'not_authorized' });

      const body = await readBody(req);
      if (!body) return json(400, { error: 'bad_request' });
      if (body.action === 'test_error' && deps.testErrors) {
        throw new Error('Sentry test error from verify-device (test@example.test)');
      }

      // An authenticator (aal2) already satisfies the second step; re-authentication
      // then uses the authenticator too, never an email code.
      if (claims.aal === 'aal2') {
        return body.action === 'reauth'
          ? json(409, { error: 'use_authenticator' })
          : json(200, { status: 'verified' });
      }

      const ip = clientIp(req);
      if (ip && !(await limit(`verify-device:ip:${await deps.hashIp(ip)}`, IP_LIMIT))) {
        return json(429, { error: 'rate_limited' });
      }
      if (!(await limit(`verify-device:user:${claims.sub}`, USER_LIMIT))) {
        return json(429, { error: 'rate_limited' });
      }
      const ids = { p_user: claims.sub, p_session: claims.session_id };

      switch (body.action) {
        case 'trust': {
          if (claims.amr?.some((m) => EMAIL_PROOF_METHODS.has(m.method))) {
            const proof = (await deps.rpc('device_email_proof', {
              ...ids,
              p_label: str(body.label, 80) ?? null,
            })) as { ok: boolean; trust_token?: string; error?: string };
            if (proof.ok) return json(200, { status: 'verified', trustToken: proof.trust_token });
            return json(ERROR_STATUS[proof.error!] ?? 400, { error: proof.error });
          }
          const token = str(body.token, 128);
          if (!token) return json(200, { status: 'untrusted' });
          const trusted = await deps.rpc('device_trust_check', { ...ids, p_token: token });
          return json(200, { status: trusted === true ? 'verified' : 'untrusted' });
        }
        case 'request':
        case 'reauth': {
          if (!(await deps.verifyCaptcha(str(body.captchaToken, 4096), ip))) {
            return json(403, { error: 'captcha_failed' });
          }
          const issued = (await deps.rpc('device_code_issue', {
            ...ids,
            p_reauth: body.action === 'reauth',
          })) as {
            ok: boolean;
            status?: string;
            error?: string;
            code?: string;
            email?: string;
            language?: Language;
          };
          if (!issued.ok) return json(ERROR_STATUS[issued.error!] ?? 400, { error: issued.error });
          if (issued.status === 'verified') return json(200, { status: 'verified' });
          await deps.sendCodeEmail(
            issued.email!,
            issued.code!,
            issued.language === 'en' ? 'en' : 'fr',
          );
          return json(200, { status: 'code_sent' });
        }
        case 'verify': {
          const result = (await deps.rpc('device_code_verify', {
            ...ids,
            p_code: str(body.code, 12) ?? '',
            p_label: str(body.label, 80) ?? null,
          })) as { ok: boolean; trust_token?: string; error?: string; attempts_left?: number };
          if (!result.ok) {
            return json(ERROR_STATUS[result.error!] ?? 400, {
              error: result.error,
              ...(result.attempts_left === undefined ? {} : { attemptsLeft: result.attempts_left }),
            });
          }
          return json(200, { status: 'verified', trustToken: result.trust_token });
        }
        default:
          return json(400, { error: 'bad_request' });
      }
    } catch (error) {
      deps.log('verify-device failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      deps.reportError(error);
      return json(500, { error: 'server_error' });
    }
  };
}
