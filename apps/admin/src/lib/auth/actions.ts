'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo, fill } from '@/lib/text';
import { requireStep } from './access';
import {
  CHALLENGE_COOKIE,
  decodeChallenge,
  encodeChallenge,
  IDLE_COOKIE,
  IDLE_LIMIT_MS,
  isSixDigitCode,
  reusableChallenge,
} from './rules';

export type FormState = { error?: string } | undefined;

export interface Enrollment {
  factorId: string;
  qrCode: string;
  secret: string;
}

const cookieOptions = (maxAgeSeconds: number) => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: maxAgeSeconds,
});

/** Starts (or restarts) the 12-hour idle window. */
async function markActive() {
  (await cookies()).set(IDLE_COOKIE, String(Date.now()), cookieOptions(IDLE_LIMIT_MS / 1000));
}

const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

const zurichTime = (iso: string): string =>
  new Intl.DateTimeFormat('fr-CH', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Zurich',
  }).format(new Date(iso));

export async function signIn(_prev: FormState, form: FormData): Promise<FormState> {
  const email = field(form, 'email');
  const password = typeof form.get('password') === 'string' ? (form.get('password') as string) : '';
  if (!email || !password) return { error: bo.signIn.invalid };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.status === 429) return { error: bo.signIn.rateLimited };
    // Same message for an unknown address and a wrong password.
    if (error.status === 400) return { error: bo.signIn.invalid };
    return { error: bo.signIn.error };
  }
  await markActive();
  redirect('/');
}

export async function signOut(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  const store = await cookies();
  store.delete(IDLE_COOKIE);
  store.delete(CHALLENGE_COOKIE);
  redirect('/login');
}

/** A new authenticator factor (any unfinished one is removed first). */
export async function beginEnrollment(): Promise<Enrollment | { error: string }> {
  await requireStep(['enroll']);
  const supabase = await createSupabaseServerClient();
  const listed = await supabase.auth.mfa.listFactors();
  for (const factor of listed.data?.all ?? []) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified') {
      await supabase.auth.mfa.unenroll({ factorId: factor.id });
    }
  }
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: `Back-office ${new Date().toISOString().slice(0, 10)}`,
  });
  if (error || !data) return { error: bo.mfa.error };
  (await cookies()).delete(CHALLENGE_COOKIE);
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

/**
 * Checks an authenticator code, to finish enrollment or the sign-in challenge.
 * One Auth challenge is reused until it expires; wrong codes are recorded and lock
 * the form for 15 minutes after 5 (see the MFA migration).
 */
export async function verifyCode(_prev: FormState, form: FormData): Promise<FormState> {
  await requireStep(['enroll', 'challenge']);
  const factorId = field(form, 'factorId');
  const code = field(form, 'code');
  if (!isSixDigitCode(code)) return { error: bo.mfa.codeFormat };

  const supabase = await createSupabaseServerClient();
  const lock = await supabase.rpc('mfa_lock_status');
  const lockedUntil = (lock.data as { locked_until: string | null } | null)?.locked_until;
  if (lock.error) return { error: bo.mfa.error };
  if (lockedUntil) return { error: fill(bo.mfa.locked, { time: zurichTime(lockedUntil) }) };

  const factors = await supabase.auth.mfa.listFactors();
  if (!factors.data?.all.some((f) => f.id === factorId && f.factor_type === 'totp')) {
    return { error: bo.mfa.error };
  }

  const store = await cookies();
  let challenge = reusableChallenge(
    decodeChallenge(store.get(CHALLENGE_COOKIE)?.value),
    factorId,
    Date.now() / 1000,
  );
  if (!challenge) {
    const created = await supabase.auth.mfa.challenge({ factorId });
    if (created.error || !created.data) return { error: bo.mfa.error };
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
      return { error: bo.mfa.expired };
    }
    if (error.code === 'mfa_verification_failed') {
      const failure = await supabase.rpc('mfa_record_failure');
      const until = (failure.data as { locked_until: string | null } | null)?.locked_until;
      return {
        error: until ? fill(bo.mfa.locked, { time: zurichTime(until) }) : bo.mfa.invalidCode,
      };
    }
    return { error: bo.mfa.error };
  }

  store.delete(CHALLENGE_COOKIE);
  await supabase.rpc('mfa_record_success');
  await markActive();
  redirect('/');
}
