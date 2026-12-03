import 'server-only';
import { cookies } from 'next/headers';
import type { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo, fill } from '@/lib/text';
import {
  CHALLENGE_COOKIE,
  decodeChallenge,
  encodeChallenge,
  IDLE_COOKIE,
  IDLE_LIMIT_MS,
  isSixDigitCode,
  reusableChallenge,
} from './rules';

/**
 * Helpers shared by the server actions. Not a 'use server' module: these take a
 * Supabase client and must never be callable from the browser.
 */
type Supabase = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export const cookieOptions = (maxAgeSeconds: number) => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: maxAgeSeconds,
});

/** Starts (or restarts) the 12-hour idle window. */
export async function markActive() {
  (await cookies()).set(IDLE_COOKIE, String(Date.now()), cookieOptions(IDLE_LIMIT_MS / 1000));
}

export const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

/** The password exactly as typed (no trimming). */
export const password = (form: FormData): string => {
  const value = form.get('password');
  return typeof value === 'string' ? value : '';
};

export const zurichTime = (iso: string): string =>
  new Intl.DateTimeFormat('fr-CH', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Zurich',
  }).format(new Date(iso));

const lockedMessage = (until: string) => fill(bo.mfa.locked, { time: zurichTime(until) });

/**
 * Checks an authenticator code for one of the user's factors. One Auth challenge is
 * reused until it expires; wrong codes are recorded and lock further attempts for
 * 15 minutes after 5 (see the MFA migration). Returns an error message, or null when
 * the code was right (the session is then aal2).
 */
export async function checkAuthenticatorCode(
  supabase: Supabase,
  factorId: string,
  code: string,
): Promise<string | null> {
  if (!isSixDigitCode(code)) return bo.mfa.codeFormat;

  const lock = await supabase.rpc('mfa_lock_status');
  if (lock.error) return bo.mfa.error;
  const lockedUntil = (lock.data as { locked_until: string | null } | null)?.locked_until;
  if (lockedUntil) return lockedMessage(lockedUntil);

  const factors = await supabase.auth.mfa.listFactors();
  if (!factors.data?.all.some((f) => f.id === factorId && f.factor_type === 'totp')) {
    return bo.mfa.error;
  }

  const store = await cookies();
  let challenge = reusableChallenge(
    decodeChallenge(store.get(CHALLENGE_COOKIE)?.value),
    factorId,
    Date.now() / 1000,
  );
  if (!challenge) {
    const created = await supabase.auth.mfa.challenge({ factorId });
    if (created.error || !created.data) return bo.mfa.error;
    challenge = { factorId, challengeId: created.data.id, expiresAt: created.data.expires_at };
    store.set(CHALLENGE_COOKIE, encodeChallenge(challenge), cookieOptions(300));
  }

  const { error } = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challenge.challengeId,
    code,
  });
  if (error) {
    if (error.code === 'mfa_challenge_expired') {
      store.delete(CHALLENGE_COOKIE);
      return bo.mfa.expired;
    }
    if (error.code === 'mfa_verification_failed') {
      const failure = await supabase.rpc('mfa_record_failure');
      const until = (failure.data as { locked_until: string | null } | null)?.locked_until;
      return until ? lockedMessage(until) : bo.mfa.invalidCode;
    }
    return bo.mfa.error;
  }

  store.delete(CHALLENGE_COOKIE);
  await supabase.rpc('mfa_record_success');
  return null;
}

/** Whether the session re-authenticated in the last 5 minutes (checked by the database). */
export async function isRecentlyAuthenticated(supabase: Supabase): Promise<boolean> {
  const { data, error } = await supabase.rpc('my_reauth_status');
  return !error && Boolean((data as { fresh_until: string | null } | null)?.fresh_until);
}
