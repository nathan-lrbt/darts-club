import { useCallback, useEffect, useRef, useState } from 'react';
import { FormMessage, PrimaryButton, TextField, TextLink, useCooldown } from '@/components/form';
import {
  finishReauthentication,
  requestEmailChange,
  requestReauthCode,
  startReauthentication,
  type SecondFactor,
} from '@/lib/auth';
import { authErrorMessage, type ErrorMessage } from '@/lib/authErrors';
import { t } from '@/lib/i18n';
import { hasErrors, validateCode, validateEmailChange } from '@/lib/validation';

export interface ChangeEmailDeps {
  start(email: string, password: string): Promise<SecondFactor>;
  resend(): Promise<void>;
  finish(userId: string, code: string, factor: SecondFactor): Promise<void>;
  change(email: string): Promise<void>;
}

export const defaultChangeEmailDeps: ChangeEmailDeps = {
  start: startReauthentication,
  resend: requestReauthCode,
  finish: finishReauthentication,
  change: requestEmailChange,
};

type Step = 'form' | 'code' | 'done';

/**
 * Email change (user-accounts "Email change"): the player re-authenticates first
 * (password, then a fresh emailed code or the authenticator app; design decision 17),
 * then Supabase Auth sends
 * a confirmation link to both addresses. The old address stays in use until then.
 *
 * Signing in again replaces the session mid-flow, so the session redirects are held
 * until the flow ends; the new session is then checked again.
 */
export function ChangeEmailForm({
  userId,
  email,
  holdRedirects,
  refresh,
  deps = defaultChangeEmailDeps,
}: {
  userId: string;
  email: string | null;
  holdRedirects: () => () => void;
  refresh: () => Promise<void>;
  deps?: ChangeEmailDeps;
}) {
  const [step, setStep] = useState<Step>('form');
  const [newEmail, setNewEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string; code?: string }>({});
  const [message, setMessage] = useState<{ text: ErrorMessage; tone: 'error' | 'info' } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [factor, setFactor] = useState<SecondFactor>('email');
  const cooldown = useCooldown();
  const release = useRef<(() => void) | null>(null);

  /** Ends the hold and checks the (new) session; safe to call more than once. */
  const settle = useCallback(async () => {
    if (!release.current) return;
    release.current();
    release.current = null;
    await refresh();
  }, [refresh]);
  // Leaving the screen mid-way also ends the hold.
  useEffect(
    () => () => {
      void settle();
    },
    [settle],
  );

  const start = async () => {
    const found = validateEmailChange(email, newEmail, password);
    setErrors(found);
    setMessage(null);
    if (hasErrors(found) || !email) return;
    setBusy(true);
    const releaseHold = holdRedirects();
    try {
      const used = await deps.start(email, password);
      release.current = releaseHold;
      setFactor(used);
      setPassword('');
      setStep('code');
      if (used === 'email') {
        cooldown.start();
        setMessage({ text: { key: 'profile.hints.reauthCodeSent' }, tone: 'info' });
      }
    } catch (error) {
      // The session may already be the new one (e.g. the code could not be sent):
      // check whichever session is current.
      release.current = releaseHold;
      await settle();
      setMessage({ text: authErrorMessage(error), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    cooldown.start();
    try {
      await deps.resend();
      setMessage({ text: { key: 'auth.hints.codeSent' }, tone: 'info' });
    } catch (error) {
      setMessage({ text: authErrorMessage(error), tone: 'error' });
    }
  };

  const confirm = async () => {
    const invalid = validateCode(code);
    setErrors({ code: invalid });
    setMessage(null);
    if (invalid) return;
    setBusy(true);
    try {
      await deps.finish(userId, code, factor);
    } catch (error) {
      setMessage({ text: authErrorMessage(error), tone: 'error' });
      setBusy(false);
      return;
    }
    try {
      await deps.change(newEmail);
      setStep('done');
    } catch (error) {
      setMessage({ text: authErrorMessage(error), tone: 'error' });
    } finally {
      setBusy(false);
      await settle();
    }
  };

  if (step === 'done') {
    return (
      <FormMessage
        message={{ key: 'profile.hints.emailChangeSent', params: { email: newEmail.trim() } }}
        tone="info"
      />
    );
  }

  if (step === 'code') {
    return (
      <>
        <FormMessage
          message={
            factor === 'authenticator'
              ? { key: 'authenticator.reauthAuthenticator' }
              : { key: 'profile.hints.reauthCode', params: { email } }
          }
          tone="info"
        />
        <TextField
          label={t('auth.fields.code')}
          value={code}
          onChangeText={setCode}
          error={errors.code}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={6}
        />
        <FormMessage message={message?.text ?? null} tone={message?.tone} />
        <PrimaryButton
          label={t('auth.actions.confirm')}
          onPress={() => void confirm()}
          busy={busy}
        />
        {factor === 'email' && (
          <TextLink
            label={
              cooldown.left > 0
                ? t('auth.actions.resendIn', { seconds: cooldown.left })
                : t('auth.actions.resend')
            }
            onPress={() => void resend()}
            disabled={cooldown.left > 0}
          />
        )}
      </>
    );
  }

  return (
    <>
      <FormMessage message={{ key: 'profile.hints.changeEmail', params: { email } }} tone="info" />
      <TextField
        label={t('profile.fields.newEmail')}
        value={newEmail}
        onChangeText={setNewEmail}
        error={errors.email}
        keyboardType="email-address"
        autoComplete="email"
        textContentType="emailAddress"
      />
      <TextField
        label={t('profile.fields.currentPassword')}
        value={password}
        onChangeText={setPassword}
        error={errors.password}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
      />
      <FormMessage message={message?.text ?? null} tone={message?.tone} />
      <PrimaryButton label={t('profile.continue')} onPress={() => void start()} busy={busy} />
    </>
  );
}
