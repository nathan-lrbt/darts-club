'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo } from '@/lib/text';
import { requireStep } from './access';
import { checkAuthenticatorCode, field, markActive, password } from './code-check';
import { CHALLENGE_COOKIE, IDLE_COOKIE } from './rules';

export type FormState = { error?: string } | undefined;

export interface Enrollment {
  factorId: string;
  qrCode: string;
  secret: string;
}

export async function signIn(_prev: FormState, form: FormData): Promise<FormState> {
  const email = field(form, 'email');
  const pw = password(form);
  if (!email || !pw) return { error: bo.signIn.invalid };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({
    email,
    password: pw,
    options: { captchaToken: field(form, 'captchaToken') || undefined },
  });
  if (error) {
    if (error.code === 'captcha_failed') return { error: bo.signIn.captcha };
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

/** Checks an authenticator code, to finish enrollment or the sign-in challenge. */
export async function verifyCode(_prev: FormState, form: FormData): Promise<FormState> {
  await requireStep(['enroll', 'challenge']);
  const supabase = await createSupabaseServerClient();
  const error = await checkAuthenticatorCode(
    supabase,
    field(form, 'factorId'),
    field(form, 'code'),
  );
  if (error) return { error };
  await markActive();
  redirect('/');
}
