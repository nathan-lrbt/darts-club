import { useRouter } from 'expo-router';
import { FormScreen } from '@/components/form';
import { ProfileEditor } from '@/components/Profile';
import { t } from '@/lib/i18n';
import { profileApi } from '@/lib/profile';
import { useAuth } from '@/lib/session';

export default function ProfileRoute() {
  const router = useRouter();
  const { userId } = useAuth();
  return (
    <FormScreen title={t('profile.title')}>
      <ProfileEditor api={profileApi} userId={userId!} onSaved={() => router.back()} />
    </FormScreen>
  );
}
