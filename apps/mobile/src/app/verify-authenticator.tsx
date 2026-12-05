import { VerifyAuthenticatorForm } from '@/components/Authenticator';
import { FormScreen } from '@/components/form';
import { t } from '@/lib/i18n';
import { useAuth } from '@/lib/session';

/** Sign-in, second step for accounts with an authenticator app. */
export default function VerifyAuthenticatorRoute() {
  const { refresh } = useAuth();
  return (
    <FormScreen title={t('authenticator.verifyTitle')} hint={t('authenticator.verifyHint')}>
      <VerifyAuthenticatorForm refresh={refresh} />
    </FormScreen>
  );
}
