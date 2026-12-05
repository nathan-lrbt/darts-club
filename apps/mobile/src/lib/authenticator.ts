import { AuthFlowError } from './authErrors';
import { supabase } from './supabase';

/**
 * Optional authenticator app (TOTP) for players (account-security "Optional authenticator
 * for players", task 4.3). Once verified, it replaces the new-device email code: the
 * database only accepts aal2 sessions for such accounts.
 *
 * Codes follow the same rules as the back-office (design decision 17): one Auth challenge
 * is reused until it expires, because many unanswered challenges suspend the account, and
 * wrong codes are recorded so that 5 of them lock further attempts for 15 minutes.
 */

/** Shown by the authenticator app next to the account. */
export const AUTHENTICATOR_ISSUER = '1205 DART CLUB';

export interface Enrollment {
  factorId: string;
  /** Base32 key, for typing it into the app by hand. */
  secret: string;
  /** otpauth:// link, opened by the authenticator app on this phone or shown as a QR code. */
  uri: string;
}

interface Challenge {
  factorId: string;
  challengeId: string;
  /** Seconds since the epoch. */
  expiresAt: number;
}

let challenge: Challenge | null = null;

/** Forgets the open challenge (tests; a new sign-in starts a new one anyway). */
export function resetAuthenticatorChallenge(): void {
  challenge = null;
}

/** The account's verified authenticator, if it has one. */
export async function verifiedAuthenticator(): Promise<string | null> {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  return (
    data.all.find((factor) => factor.factor_type === 'totp' && factor.status === 'verified')?.id ??
    null
  );
}

/** True when this session still has to pass the authenticator (aal1, account has one). */
export async function needsAuthenticator(): Promise<boolean> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  return data.currentLevel === 'aal1' && data.nextLevel === 'aal2';
}

const lockedUntil = (data: unknown): string | null =>
  (data as { locked_until?: string | null } | null)?.locked_until ?? null;

/**
 * Checks a code from the authenticator app for `factorId`. On success the session is
 * aal2. Throws an AuthFlowError: `invalid`, `expired` (ask again) or `locked`.
 */
export async function checkAuthenticatorCode(factorId: string, code: string): Promise<void> {
  const typed = code.trim();
  if (!/^\d{6}$/.test(typed)) throw new AuthFlowError('invalid');

  const lock = await supabase.rpc('mfa_lock_status');
  if (lock.error) throw lock.error;
  const locked = lockedUntil(lock.data);
  if (locked) throw new AuthFlowError('locked', { lockedUntil: locked });

  if (
    !challenge ||
    challenge.factorId !== factorId ||
    challenge.expiresAt - 15 <= Date.now() / 1000
  ) {
    const created = await supabase.auth.mfa.challenge({ factorId });
    if (created.error) throw created.error;
    challenge = { factorId, challengeId: created.data.id, expiresAt: created.data.expires_at };
  }

  const { error } = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challenge.challengeId,
    code: typed,
  });
  if (error) {
    if (error.code === 'mfa_challenge_expired') {
      challenge = null;
      throw new AuthFlowError('expired');
    }
    if (error.code === 'mfa_verification_failed') {
      const failure = await supabase.rpc('mfa_record_failure');
      const until = lockedUntil(failure.data);
      throw until
        ? new AuthFlowError('locked', { lockedUntil: until })
        : new AuthFlowError('invalid');
    }
    throw error;
  }
  challenge = null;
  await supabase.rpc('mfa_record_success');
}

/** Sign-in or re-authentication with the account's authenticator. */
export async function verifyWithAuthenticator(code: string): Promise<void> {
  const factorId = await verifiedAuthenticator();
  if (!factorId) throw new AuthFlowError('no_authenticator');
  await checkAuthenticatorCode(factorId, code);
}

/**
 * Starts adding an authenticator (after re-authenticating). An unfinished earlier attempt
 * is removed first, so only one pending factor ever exists.
 */
export async function startAuthenticatorEnrollment(): Promise<Enrollment> {
  const list = await supabase.auth.mfa.listFactors();
  if (list.error) throw list.error;
  for (const factor of list.data.all) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified') {
      const removed = await supabase.auth.mfa.unenroll({ factorId: factor.id });
      if (removed.error) throw removed.error;
    }
  }
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    issuer: AUTHENTICATOR_ISSUER,
    friendlyName: 'App',
  });
  if (error) throw error;
  return { factorId: data.id, secret: data.totp.secret, uri: data.totp.uri };
}

/** Finishes adding it with the first code the app shows; the session becomes aal2. */
export async function confirmAuthenticatorEnrollment(
  factorId: string,
  code: string,
): Promise<void> {
  await checkAuthenticatorCode(factorId, code);
}

/**
 * Removes the authenticator (after re-authenticating with it, so the session is aal2).
 * New devices are then confirmed by email again.
 */
export async function removeAuthenticator(factorId: string): Promise<void> {
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) throw error;
  const refreshed = await supabase.auth.refreshSession();
  if (refreshed.error) throw refreshed.error;
}
