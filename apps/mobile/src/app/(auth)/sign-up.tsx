import { useState } from 'react';
import { useRouter } from 'expo-router';
import {
  CheckboxRow,
  FormMessage,
  FormScreen,
  PrimaryButton,
  TextField,
  TextLink,
} from '@/components/form';
import { signUp } from '@/lib/auth';
import { authErrorMessage, type ErrorMessage } from '@/lib/authErrors';
import { t } from '@/lib/i18n';
import { hasErrors, validateSignUp, type FieldErrors, type SignUpValues } from '@/lib/validation';

const EMPTY: SignUpValues = {
  firstName: '',
  lastName: '',
  email: '',
  password: '',
  birthdate: '',
  phone: '',
  acceptTerms: false,
  acceptPrivacy: false,
};

export default function SignUpScreen() {
  const router = useRouter();
  const [values, setValues] = useState<SignUpValues>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors<SignUpValues>>({});
  const [message, setMessage] = useState<ErrorMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const set =
    <K extends keyof SignUpValues>(key: K) =>
    (value: SignUpValues[K]) =>
      setValues((v) => ({ ...v, [key]: value }));

  const submit = async () => {
    const found = validateSignUp(values);
    setErrors(found);
    setMessage(found.acceptTerms ? { key: found.acceptTerms } : null);
    if (hasErrors(found)) return;
    setBusy(true);
    try {
      await signUp(values);
      // Same next step whether or not the address already had an account.
      router.replace({ pathname: '/confirm-email', params: { email: values.email.trim() } });
    } catch (error) {
      setMessage(authErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen title={t('auth.titles.signUp')}>
      <TextField
        label={t('auth.fields.firstName')}
        value={values.firstName}
        onChangeText={set('firstName')}
        error={errors.firstName}
        autoComplete="given-name"
      />
      <TextField
        label={t('auth.fields.lastName')}
        value={values.lastName}
        onChangeText={set('lastName')}
        error={errors.lastName}
        autoComplete="family-name"
      />
      <TextField
        label={t('auth.fields.email')}
        value={values.email}
        onChangeText={set('email')}
        error={errors.email}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
      />
      <TextField
        label={t('auth.fields.password')}
        value={values.password}
        onChangeText={set('password')}
        error={errors.password}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
      />
      <TextField
        label={t('auth.fields.birthdate')}
        value={values.birthdate}
        onChangeText={set('birthdate')}
        error={errors.birthdate}
        keyboardType="numbers-and-punctuation"
        autoComplete="birthdate-full"
      />
      <TextField
        label={t('auth.fields.phone')}
        value={values.phone}
        onChangeText={set('phone')}
        error={errors.phone}
        keyboardType="phone-pad"
        autoComplete="tel"
      />
      <CheckboxRow
        label={t('auth.consent.terms')}
        value={values.acceptTerms}
        onChange={set('acceptTerms')}
      />
      <CheckboxRow
        label={t('auth.consent.privacy')}
        value={values.acceptPrivacy}
        onChange={set('acceptPrivacy')}
      />
      <FormMessage message={message} />
      <PrimaryButton label={t('auth.actions.signUp')} onPress={() => void submit()} busy={busy} />
      <TextLink label={t('auth.actions.toSignIn')} onPress={() => router.back()} />
    </FormScreen>
  );
}
