import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { colors, spacing, typography } from '@dartclub/shared/theme';
import { FormMessage, PrimaryButton, TextLink } from '@/components/form';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { ProfileSummary } from '@/components/Profile';
import { ProfileBadges } from '@/components/Wallet';
import { signOut, signOutEverywhere } from '@/lib/auth';
import { authErrorMessage, type ErrorMessage } from '@/lib/authErrors';
import { t } from '@/lib/i18n';
import { profileApi } from '@/lib/profile';
import { rewardsApi } from '@/lib/rewards';
import { useAuth } from '@/lib/session';
import { sendTestErrors, testErrorsEnabled } from '@/lib/testError';

export default function AccountScreen() {
  const router = useRouter();
  const { userId, email } = useAuth();
  const [refreshKey, setRefreshKey] = useState(0);
  useFocusEffect(useCallback(() => setRefreshKey((k) => k + 1), []));
  const [message, setMessage] = useState<ErrorMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const [testSent, setTestSent] = useState(false);

  const everywhere = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await signOutEverywhere(userId!);
    } catch (error) {
      setMessage(authErrorMessage(error));
      setBusy(false);
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('tabs.account')}
      </Text>
      <ProfileSummary
        api={profileApi}
        userId={userId!}
        email={email}
        refreshKey={refreshKey}
        onEdit={() => router.push('/profile')}
        onChangeEmail={() => router.push('/change-email')}
      />
      <ProfileBadges api={rewardsApi} refreshKey={refreshKey} />
      <TextLink label={t('wallet.open')} onPress={() => router.push('/wallet')} />
      <TextLink label={t('authenticator.open')} onPress={() => router.push('/authenticator')} />
      <LanguageSwitch userId={userId} />
      <FormMessage message={message} />
      <PrimaryButton label={t('auth.actions.signOut')} onPress={() => void signOut()} />
      <TextLink
        label={t('auth.actions.signOutEverywhere')}
        onPress={() => void everywhere()}
        disabled={busy}
      />
      {testErrorsEnabled() ? (
        <>
          <TextLink
            label={t('debug.sendTestError')}
            onPress={() => void sendTestErrors().then(() => setTestSent(true))}
          />
          {testSent ? <Text style={styles.note}>{t('debug.testErrorSent')}</Text> : null}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    backgroundColor: colors.ink,
  },
  note: { color: colors.cream, textAlign: 'center' },
  title: {
    color: colors.gold,
    fontSize: typography.size.xl,
    fontFamily: typography.family.heading,
    textAlign: 'center',
  },
});
