import { useEffect, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  FormMessage,
  FormScreen,
  PrimaryButton,
  TextField,
  TextLink,
  useCooldown,
} from '@/components/form';
import { confirmSignUp, resendSignUp } from '@/lib/auth';
import { authErrorMessage, type ErrorMessage } from '@/lib/authErrors';
import { t } from '@/lib/i18n';
import { validateCode } from '@/lib/validation';

/** Enter the sign-up code. Confirming signs in; the session provider takes over. */
export default function ConfirmEmailScreen() {
  const { email = '', resend } = useLocalSearchParams<{ email?: string; resend?: string }>();
  const router = useRouter();
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>();
  const [message, setMessage] = useState<{ text: ErrorMessage; tone: 'error' | 'info' } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const cooldown = useCooldown();
  const sentOnOpen = useRef(false);

  const sendAgain = async () => {
    cooldown.start();
    try {
      await resendSignUp(email);
      // Supabase answers the same whether or not the address still awaits confirmation.
      setMessage({ text: { key: 'auth.hints.confirmResent' }, tone: 'info' });
    } catch (error) {
      setMessage({ text: authErrorMessage(error), tone: 'error' });
    }
  };

  // Coming from sign-in with an unconfirmed address: send a fresh code once.
  useEffect(() => {
    if (resend === '1' && !sentOnOpen.current) {
      sentOnOpen.current = true;
      void sendAgain();
    }
  });

  const submit = async () => {
    const invalid = validateCode(code);
    setCodeError(invalid);
    if (invalid) return;
    setBusy(true);
    setMessage(null);
    try {
      await confirmSignUp(email, code);
    } catch (error) {
      // The link in the same email uses up the code: the address may already be confirmed.
      const expired = (error as { code?: string }).code === 'otp_expired';
      setMessage({
        text: expired ? { key: 'auth.errors.confirmCodeExpired' } : authErrorMessage(error),
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen
      title={t('auth.titles.confirmEmail')}
      hint={t('auth.hints.confirmEmail', { email })}
    >
      <TextField
        label={t('auth.fields.code')}
        value={code}
        onChangeText={setCode}
        error={codeError}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
      />
      <FormMessage message={message?.text ?? null} tone={message?.tone} />
      <PrimaryButton label={t('auth.actions.confirm')} onPress={() => void submit()} busy={busy} />
      <TextLink
        label={
          cooldown.left > 0
            ? t('auth.actions.resendIn', { seconds: cooldown.left })
            : t('auth.actions.resend')
        }
        onPress={() => void sendAgain()}
        disabled={cooldown.left > 0}
      />
      <TextLink label={t('auth.actions.toSignIn')} onPress={() => router.replace('/sign-in')} />
    </FormScreen>
  );
}
