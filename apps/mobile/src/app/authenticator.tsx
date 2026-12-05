import { AuthenticatorSettings } from '@/components/Authenticator';
import { FormScreen } from '@/components/form';
import { t } from '@/lib/i18n';
import { useAuth } from '@/lib/session';

export default function AuthenticatorRoute() {
  const { userId, email, holdRedirects, refresh } = useAuth();
  return (
    <FormScreen title={t('authenticator.title')}>
      <AuthenticatorSettings
        userId={userId!}
        email={email}
        holdRedirects={holdRedirects}
        refresh={refresh}
      />
    </FormScreen>
  );
}
