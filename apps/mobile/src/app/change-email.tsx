import { ChangeEmailForm } from '@/components/ChangeEmail';
import { FormScreen } from '@/components/form';
import { t } from '@/lib/i18n';
import { useAuth } from '@/lib/session';

export default function ChangeEmailRoute() {
  const { userId, email, holdRedirects, refresh } = useAuth();
  return (
    <FormScreen title={t('profile.changeEmail')}>
      <ChangeEmailForm
        userId={userId!}
        email={email}
        holdRedirects={holdRedirects}
        refresh={refresh}
      />
    </FormScreen>
  );
}
