import { formatTime } from '@dartclub/shared/time';
import { i18n } from './i18n';

/** A refusal from verify-device or the authenticator check, with its error code. */
export class AuthFlowError extends Error {
  constructor(
    readonly code: string,
    readonly details: { attemptsLeft?: number; lockedUntil?: string } = {},
  ) {
    super(code);
    this.name = 'AuthFlowError';
  }
}

export interface ErrorMessage {
  key: string;
  params?: Record<string, unknown>;
}

const BY_CODE: Record<string, string> = {
  invalid_credentials: 'auth.errors.invalidCredentials',
  email_not_confirmed: 'auth.errors.emailNotConfirmed',
  weak_password: 'auth.errors.weakPassword',
  over_request_rate_limit: 'auth.errors.rateLimited',
  over_email_send_rate_limit: 'auth.errors.rateLimited',
  rate_limited: 'auth.errors.rateLimited',
  otp_expired: 'auth.errors.codeExpired',
  expired: 'auth.errors.codeExpired',
  no_code: 'auth.errors.codeExpired',
  too_many_attempts: 'auth.errors.tooManyAttempts',
  captcha_failed: 'auth.errors.captcha',
  user_banned: 'auth.errors.suspended',
};

/**
 * Translation key for an error from Supabase Auth, the sign-up hook or verify-device.
 * Messages never reveal whether an account exists.
 */
export function authErrorMessage(error: unknown): ErrorMessage {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  const text = typeof message === 'string' ? message : '';
  if (error instanceof AuthFlowError && error.code === 'locked' && error.details.lockedUntil) {
    const until = new Date(error.details.lockedUntil);
    return {
      key: 'authenticator.locked',
      params: { time: formatTime(until, i18n.language === 'en' ? 'en' : 'fr') },
    };
  }
  if (error instanceof AuthFlowError && error.code === 'invalid') {
    const left = error.details.attemptsLeft;
    return left === undefined
      ? { key: 'auth.errors.invalidCode' }
      : { key: 'auth.errors.invalidCodeLeft', params: { count: left } };
  }
  // Codes chosen by our auth hooks (see the sign-up and access-token hooks).
  const underage = /underage:(\d+)/.exec(text);
  if (underage) return { key: 'auth.errors.underage', params: { age: Number(underage[1]) } };
  if (text.includes('account_suspended')) return { key: 'auth.errors.suspended' };
  if (text.includes('terms_not_accepted')) return { key: 'auth.errors.consentRequired' };
  if (text.includes('birthdate_required')) return { key: 'auth.errors.invalidBirthdate' };
  if (typeof code === 'string' && BY_CODE[code]) return { key: BY_CODE[code] };
  return { key: 'auth.errors.generic' };
}

/** API answers meaning the sign-in itself is no longer valid (JWT refused). */
const REVOKED_API_CODES = new Set(['PGRST301', 'PGRST302', 'PGRST303']);

/**
 * True when the server refuses the session itself: the account was deleted, or the
 * session was ended elsewhere (sign out everywhere, role change, factor reset). Such
 * a session can never work again, unlike a network failure.
 */
export function isRevokedSession(error: unknown): boolean {
  if (error instanceof AuthFlowError) return error.code === 'not_authorized';
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && REVOKED_API_CODES.has(code);
}
