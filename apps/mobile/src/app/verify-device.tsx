import { useEffect, useRef, useState } from 'react';
import {
  FormMessage,
  FormScreen,
  PrimaryButton,
  TextField,
  TextLink,
  useCooldown,
} from '@/components/form';
import { requestDeviceCode, signOut, verifyDeviceCode } from '@/lib/auth';
import { authErrorMessage, type ErrorMessage } from '@/lib/authErrors';
import { t } from '@/lib/i18n';
import { useAuth } from '@/lib/session';
import { validateCode } from '@/lib/validation';

/** New device: the code emailed by verify-device must be entered before using the app. */
export default function VerifyDeviceScreen() {
  const { userId, email, refresh } = useAuth();
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>();
  const [message, setMessage] = useState<{ text: ErrorMessage; tone: 'error' | 'info' } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const cooldown = useCooldown();
  const requested = useRef(false);

  const send = async () => {
    cooldown.start();
    try {
      await requestDeviceCode();
      setMessage({ text: { key: 'auth.hints.codeSent' }, tone: 'info' });
    } catch (error) {
      setMessage({ text: authErrorMessage(error), tone: 'error' });
    }
  };

  useEffect(() => {
    if (!requested.current) {
      requested.current = true;
      void send();
    }
  });

  const submit = async () => {
    const invalid = validateCode(code);
    setCodeError(invalid);
    if (invalid) return;
    setBusy(true);
    setMessage(null);
    try {
      await verifyDeviceCode(userId!, code);
      await refresh();
    } catch (error) {
      setMessage({ text: authErrorMessage(error), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen
      title={t('auth.titles.verifyDevice')}
      hint={t('auth.hints.verifyDevice', { email: email ?? '' })}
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
        onPress={() => void send()}
        disabled={cooldown.left > 0}
      />
      <TextLink label={t('auth.actions.otherAccount')} onPress={() => void signOut()} />
    </FormScreen>
  );
}
