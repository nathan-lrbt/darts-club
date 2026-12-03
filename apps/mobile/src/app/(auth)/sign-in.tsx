import { useState } from 'react';
import { useRouter } from 'expo-router';
import { FormMessage, FormScreen, PrimaryButton, TextField, TextLink } from '@/components/form';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { signIn } from '@/lib/auth';
import { authErrorMessage, type ErrorMessage } from '@/lib/authErrors';
import { t } from '@/lib/i18n';
import { hasErrors, validateSignIn } from '@/lib/validation';

export default function SignInScreen() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<ReturnType<typeof validateSignIn>>({});
  const [message, setMessage] = useState<ErrorMessage | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const found = validateSignIn(email, password);
    setErrors(found);
    setMessage(null);
    if (hasErrors(found)) return;
    setBusy(true);
    try {
      await signIn(email, password);
      // The session provider takes over (device check, then the app).
    } catch (error) {
      if ((error as { code?: string }).code === 'email_not_confirmed') {
        router.push({ pathname: '/confirm-email', params: { email: email.trim(), resend: '1' } });
      } else {
        setMessage(authErrorMessage(error));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen title={t('auth.titles.signIn')}>
      <TextField
        label={t('auth.fields.email')}
        value={email}
        onChangeText={setEmail}
        error={errors.email}
        keyboardType="email-address"
        autoComplete="email"
        textContentType="username"
      />
      <TextField
        label={t('auth.fields.password')}
        value={password}
        onChangeText={setPassword}
        error={errors.password}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
      />
      <FormMessage message={message} />
      <PrimaryButton label={t('auth.actions.signIn')} onPress={() => void submit()} busy={busy} />
      <TextLink
        label={t('auth.actions.forgotPassword')}
        onPress={() => router.push('/forgot-password')}
      />
      <TextLink label={t('auth.actions.toSignUp')} onPress={() => router.push('/sign-up')} />
      <LanguageSwitch />
    </FormScreen>
  );
}
