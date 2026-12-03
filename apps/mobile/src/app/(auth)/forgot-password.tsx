import { useEffect, useRef, useState } from 'react';
import { FormMessage, FormScreen, PrimaryButton, TextField } from '@/components/form';
import { requestPasswordReset, setNewPassword, verifyResetCode } from '@/lib/auth';
import { authErrorMessage, type ErrorMessage } from '@/lib/authErrors';
import { t } from '@/lib/i18n';
import { useAuth } from '@/lib/session';
import { isEmail, validateCode, validatePassword } from '@/lib/validation';

/**
 * Step 1: email -> a reset code is sent (same answer whether or not the account exists).
 * Step 2: code + new password. The code signs in mid-way, so redirects are held until
 * the password is set (or the screen is left).
 */
export default function ForgotPasswordScreen() {
  const { holdRedirects, refresh } = useAuth();
  const [step, setStep] = useState<'email' | 'reset'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; code?: string; password?: string }>({});
  const [message, setMessage] = useState<ErrorMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const release = useRef<(() => void) | null>(null);
  const codeAccepted = useRef(false);

  useEffect(
    () => () => {
      if (release.current) {
        release.current();
        void refresh();
      }
    },
    [refresh],
  );

  const sendCode = async () => {
    const invalid = isEmail(email) ? undefined : 'auth.errors.invalidEmail';
    setErrors({ email: invalid });
    if (invalid) return;
    setBusy(true);
    setMessage(null);
    try {
      await requestPasswordReset(email);
      setStep('reset');
    } catch (error) {
      setMessage(authErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    const found = {
      code: codeAccepted.current ? undefined : validateCode(code),
      password: validatePassword(password),
    };
    setErrors(found);
    if (found.code || found.password) return;
    setBusy(true);
    setMessage(null);
    try {
      if (!codeAccepted.current) {
        release.current ??= holdRedirects();
        await verifyResetCode(email, code);
        codeAccepted.current = true;
      }
      await setNewPassword(password);
      release.current?.();
      release.current = null;
      await refresh();
    } catch (error) {
      setMessage(authErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  if (step === 'email') {
    return (
      <FormScreen title={t('auth.titles.forgotPassword')} hint={t('auth.hints.forgotPassword')}>
        <TextField
          label={t('auth.fields.email')}
          value={email}
          onChangeText={setEmail}
          error={errors.email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
        />
        <FormMessage message={message} />
        <PrimaryButton
          label={t('auth.actions.sendCode')}
          onPress={() => void sendCode()}
          busy={busy}
        />
      </FormScreen>
    );
  }
  return (
    <FormScreen
      title={t('auth.titles.forgotPassword')}
      hint={t('auth.hints.resetSent', { email: email.trim() })}
    >
      <TextField
        label={t('auth.fields.code')}
        value={code}
        onChangeText={setCode}
        error={errors.code}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        maxLength={6}
        editable={!codeAccepted.current}
      />
      <TextField
        label={t('auth.fields.newPassword')}
        value={password}
        onChangeText={setPassword}
        error={errors.password}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
      />
      <FormMessage message={message} />
      <PrimaryButton
        label={t('auth.actions.setPassword')}
        onPress={() => void reset()}
        busy={busy}
      />
    </FormScreen>
  );
}
