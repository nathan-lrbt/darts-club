import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, typography } from '@dartclub/shared/theme';
import { FormMessage, PrimaryButton, TextLink } from '@/components/form';
import { signOut, signOutEverywhere } from '@/lib/auth';
import { authErrorMessage, type ErrorMessage } from '@/lib/authErrors';
import { t } from '@/lib/i18n';
import { useAuth } from '@/lib/session';

export default function AccountScreen() {
  const { userId, email } = useAuth();
  const [message, setMessage] = useState<ErrorMessage | null>(null);
  const [busy, setBusy] = useState(false);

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
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('tabs.account')}
      </Text>
      <Text style={styles.email}>{email}</Text>
      <FormMessage message={message} />
      <PrimaryButton label={t('auth.actions.signOut')} onPress={() => void signOut()} />
      <TextLink
        label={t('auth.actions.signOutEverywhere')}
        onPress={() => void everywhere()}
        disabled={busy}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    backgroundColor: colors.ink,
  },
  title: {
    color: colors.gold,
    fontSize: typography.size.xl,
    fontFamily: typography.family.heading,
    textAlign: 'center',
  },
  email: { color: colors.cream, textAlign: 'center' },
});
