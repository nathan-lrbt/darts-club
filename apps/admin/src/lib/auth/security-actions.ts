'use server';

import { refresh } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo } from '@/lib/text';
import { requireStaff } from './access';
import type { Enrollment, FormState } from './actions';
import {
  checkAuthenticatorCode,
  field,
  isRecentlyAuthenticated,
  markActive,
  password,
} from './code-check';
import { CHALLENGE_COOKIE, isSixDigitCode, safeNext } from './rules';

/**
 * Re-authentication (task 4.6): password and authenticator code again. Signing in
 * with the password opens a new session (Auth records the time of each method); the
 * previous session is then ended. Sensitive RPCs check the times in the database.
 */
export async function reauthenticate(_prev: FormState, form: FormData): Promise<FormState> {
  const access = await requireStaff();
  const pw = password(form);
  const code = field(form, 'code');
  if (!pw) return { error: bo.reauth.invalidPassword };
  // Checked before the password sign-in, which would otherwise drop the session to aal1.
  if (!isSixDigitCode(code)) return { error: bo.mfa.codeFormat };

  const supabase = await createSupabaseServerClient();
  const previous = (await supabase.auth.getClaims()).data?.claims?.session_id as string | undefined;
  const signedIn = await supabase.auth.signInWithPassword({
    email: access.email,
    password: pw,
    options: { captchaToken: field(form, 'captchaToken') || undefined },
  });
  if (signedIn.error) {
    if (signedIn.error.code === 'captcha_failed') return { error: bo.signIn.captcha };
    return {
      error: signedIn.error.status === 429 ? bo.signIn.rateLimited : bo.reauth.invalidPassword,
    };
  }
  if (previous) await supabase.rpc('end_my_other_session', { p_session: previous });
  (await cookies()).delete(CHALLENGE_COOKIE);

  const error = await checkAuthenticatorCode(supabase, field(form, 'factorId'), code);
  if (error) return { error };
  await markActive();
  redirect(safeNext(field(form, 'next')));
}

/** Server-side guard for factor changes: staff with a recent re-authentication. */
async function freshStaffClient() {
  await requireStaff();
  const supabase = await createSupabaseServerClient();
  return (await isRecentlyAuthenticated(supabase)) ? supabase : null;
}

/** Starts adding a backup authenticator (any unfinished one is removed first). */
export async function beginBackupEnrollment(): Promise<Enrollment | { error: string }> {
  const supabase = await freshStaffClient();
  if (!supabase) return { error: bo.security.needReauth };
  const listed = await supabase.auth.mfa.listFactors();
  for (const factor of listed.data?.all ?? []) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified') {
      await supabase.auth.mfa.unenroll({ factorId: factor.id });
    }
  }
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: `Secours ${new Date().toISOString().slice(0, 10)}`,
  });
  if (error || !data) return { error: bo.mfa.error };
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

/** Confirms the backup authenticator with its first code. */
export async function verifyBackupCode(_prev: FormState, form: FormData): Promise<FormState> {
  const supabase = await freshStaffClient();
  if (!supabase) return { error: bo.security.needReauth };
  const error = await checkAuthenticatorCode(
    supabase,
    field(form, 'factorId'),
    field(form, 'code'),
  );
  if (error) return { error };
  redirect('/security?done=added');
}

/** Removes an authenticator; the last one always stays. */
export async function removeFactor(form: FormData): Promise<void> {
  const supabase = await freshStaffClient();
  if (!supabase) redirect('/reauth?next=/security');
  const factorId = field(form, 'factorId');
  const { data } = await supabase.auth.mfa.listFactors();
  const verified = data?.totp ?? [];
  if (verified.length < 2 || !verified.some((f) => f.id === factorId)) {
    redirect('/security?done=last');
  }
  await supabase.auth.mfa.unenroll({ factorId });
  redirect('/security?done=removed');
}

export type PinState = { ok: string } | { error: string } | undefined;

/**
 * Sets the staff member's own PIN for shared bar tablets (task 4.8). Needs a recent
 * re-authentication; the database checks it again and refuses trivial PINs.
 */
export async function setPin(_prev: PinState, form: FormData): Promise<PinState> {
  const s = bo.security;
  const supabase = await freshStaffClient();
  if (!supabase) return { error: s.pinNeedReauth };
  const pin = field(form, 'pin');
  if (!/^\d{6}$/.test(pin)) return { error: s.pinErrors.format };
  if (field(form, 'confirm') !== pin) return { error: s.pinErrors.mismatch };
  const { data, error } = await supabase.rpc('set_my_pin', { p_pin: pin });
  const result = data as { ok?: boolean; error?: string } | null;
  if (error) {
    return { error: error.message === 'reauth_required' ? s.pinNeedReauth : s.pinErrors.generic };
  }
  if (!result?.ok) {
    return {
      error: result?.error === 'trivial_pin' ? s.pinErrors.trivial_pin : s.pinErrors.format,
    };
  }
  refresh();
  return { ok: s.pinSaved };
}
