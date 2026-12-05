import { FunctionsHttpError } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import { AuthFlowError } from './authErrors';
import { verifiedAuthenticator, verifyWithAuthenticator } from './authenticator';
import { captchaToken } from './captcha';
import { i18n } from './i18n';
import { LEGAL_VERSIONS } from './legal';
import { secureStorage } from './secureStorage';
import { supabase } from './supabase';
import { parseBirthdate, type SignUpValues } from './validation';

/** Device trust tokens are per account: several people may use one phone. */
const trustKey = (userId: string) => `dartclub.deviceTrust.${userId}`;
const deviceLabel = () => `${Platform.OS} ${String(Platform.Version)}`;

async function verifyDevice(
  body: Record<string, unknown>,
): Promise<{ status: string; trustToken?: string }> {
  const { data, error } = await supabase.functions.invoke('verify-device', { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = (await (error.context as Response).json().catch(() => ({}))) as {
        error?: string;
        attemptsLeft?: number;
      };
      throw new AuthFlowError(payload.error ?? 'server_error', {
        attemptsLeft: payload.attemptsLeft,
      });
    }
    throw error;
  }
  return data as { status: string; trustToken?: string };
}

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
    options: { captchaToken: await captchaToken() },
  });
  if (error) throw error;
}

/** Creates the account; Supabase then emails the confirmation code (same answer if the email exists). */
export async function signUp(values: SignUpValues): Promise<void> {
  const { error } = await supabase.auth.signUp({
    email: values.email.trim(),
    password: values.password,
    options: {
      captchaToken: await captchaToken(),
      data: {
        first_name: values.firstName.trim(),
        last_name: values.lastName.trim(),
        birthdate: parseBirthdate(values.birthdate),
        phone: values.phone.trim() || null,
        language: i18n.language,
        terms_version: LEGAL_VERSIONS.terms,
        privacy_version: LEGAL_VERSIONS.privacy,
      },
    },
  });
  if (error) throw error;
}

export async function confirmSignUp(email: string, code: string): Promise<void> {
  const { error } = await supabase.auth.verifyOtp({
    email: email.trim(),
    token: code.trim(),
    type: 'email',
  });
  if (error) throw error;
}

export async function resendSignUp(email: string): Promise<void> {
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: email.trim(),
    options: { captchaToken: await captchaToken() },
  });
  if (error) throw error;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    captchaToken: await captchaToken(),
  });
  if (error) throw error;
}

/** Signs in with the emailed reset code (step 1 of the reset). */
export async function verifyResetCode(email: string, code: string): Promise<void> {
  const { error } = await supabase.auth.verifyOtp({
    email: email.trim(),
    token: code.trim(),
    type: 'recovery',
  });
  if (error) throw error;
}

/** Sets the new password of the signed-in user (step 2 of the reset). */
export async function setNewPassword(password: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

export async function sessionStatus(): Promise<{ verified: boolean }> {
  const { data, error } = await supabase.rpc('my_session_status');
  if (error) throw error;
  return { verified: (data as { verified: boolean }).verified };
}

/**
 * Tries to verify the current session without a code: with this device's trust token,
 * or because the session was opened with an email code. Stores any new trust token.
 */
export async function trustThisDevice(userId: string): Promise<boolean> {
  const token = await secureStorage.getItem(trustKey(userId));
  const result = await verifyDevice({
    action: 'trust',
    token: token ?? undefined,
    label: deviceLabel(),
  });
  if (result.trustToken) await secureStorage.setItem(trustKey(userId), result.trustToken);
  return result.status === 'verified';
}

export async function requestDeviceCode(): Promise<void> {
  await verifyDevice({ action: 'request', captchaToken: await captchaToken() });
}

export async function verifyDeviceCode(userId: string, code: string): Promise<void> {
  const result = await verifyDevice({ action: 'verify', code: code.trim(), label: deviceLabel() });
  if (result.trustToken) await secureStorage.setItem(trustKey(userId), result.trustToken);
}

/** The second factor of a re-authentication: an emailed code, or the authenticator app. */
export type SecondFactor = 'email' | 'authenticator';

/**
 * Re-authentication, step 1 (task 4.6, design decision 17): signs in again with the
 * password, which opens a new session and ends the previous one. Accounts with an
 * authenticator then use it; the others get a fresh emailed code. Callers hold the
 * session redirects meanwhile (see `holdRedirects`).
 */
export async function startReauthentication(
  email: string,
  password: string,
): Promise<SecondFactor> {
  const previous = (await supabase.auth.getClaims()).data?.claims?.session_id as string | undefined;
  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken: await captchaToken() },
  });
  if (error) throw error;
  if (previous) await supabase.rpc('end_my_other_session', { p_session: previous });
  if (await verifiedAuthenticator()) return 'authenticator';
  await requestReauthCode();
  return 'email';
}

/** Emails a re-authentication code (again), even on an already verified session. */
export async function requestReauthCode(): Promise<void> {
  await verifyDevice({ action: 'reauth', captchaToken: await captchaToken() });
}

/**
 * Re-authentication, step 2: the emailed code or the authenticator code. The session is
 * then fresh for 5 minutes.
 */
export async function finishReauthentication(
  userId: string,
  code: string,
  factor: SecondFactor = 'email',
): Promise<void> {
  if (factor === 'authenticator') await verifyWithAuthenticator(code);
  else await verifyDeviceCode(userId, code);
}

/**
 * Asks Supabase Auth to change the address (run right after re-authenticating). Both
 * addresses receive a confirmation link; the old one stays in use until then.
 */
export async function requestEmailChange(email: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ email: email.trim() });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  await supabase.auth.signOut({ scope: 'local' });
}

/** Revokes every session and every trusted device of the account. */
export async function signOutEverywhere(userId: string): Promise<void> {
  const { error } = await supabase.from('trusted_devices').delete().eq('user_id', userId);
  if (error) throw error;
  await secureStorage.removeItem(trustKey(userId));
  const signedOut = await supabase.auth.signOut({ scope: 'global' });
  if (signedOut.error) throw signedOut.error;
}
