import type React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { colors, spacing } from '@dartclub/shared/theme';
import { CaptchaHost } from '@/components/Captcha';
import { PrimaryButton, TextLink } from '@/components/form';
import { signOut } from '@/lib/auth';
import { languageScreenLayout } from '@/components/LanguageSwitch';
import { t } from '@/lib/i18n';
import { applyInitialLanguage, useLanguage } from '@/lib/language';
import { Sentry } from '@/lib/sentry';
import { AuthProvider, useAuth } from '@/lib/session';

/**
 * Only the screens of the current auth status exist: signed-out users cannot open app
 * screens, even from a link (the server refuses their calls anyway).
 */
applyInitialLanguage();

/** Group routes keep their navigator (and its state); their own layouts re-render. */
const rootScreenLayout = (props: { route: { name: string }; children: React.ReactNode }) =>
  props.route.name.startsWith('(') ? <>{props.children}</> : languageScreenLayout(props);

export function RootNavigator() {
  const { status, refresh } = useAuth();
  useLanguage(); // screen titles below

  if (status === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.gold} accessibilityLabel={t('common.loading')} />
      </View>
    );
  }
  if (status === 'offline') {
    return (
      <View style={styles.center}>
        <Text style={styles.text}>{t('auth.hints.offline')}</Text>
        <PrimaryButton label={t('auth.actions.retry')} onPress={() => void refresh()} />
        <TextLink label={t('auth.actions.signOut')} onPress={() => void signOut()} />
      </View>
    );
  }
  return (
    <Stack
      screenOptions={{ headerStyle: { backgroundColor: colors.ink }, headerTintColor: colors.gold }}
      screenLayout={rootScreenLayout}
    >
      <Stack.Protected guard={status === 'signedOut'}>
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={status === 'verifyDevice'}>
        <Stack.Screen name="verify-device" options={{ title: '' }} />
      </Stack.Protected>
      <Stack.Protected guard={status === 'verifyAuthenticator'}>
        <Stack.Screen name="verify-authenticator" options={{ title: '' }} />
      </Stack.Protected>
      <Stack.Protected guard={status === 'ready'}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="my-qr" options={{ presentation: 'modal', title: t('myQr.title') }} />
        <Stack.Screen name="scan" options={{ presentation: 'modal', title: t('scan.title') }} />
        <Stack.Screen name="r/[code]" options={{ title: '' }} />
        <Stack.Screen name="wallet" options={{ title: t('wallet.title') }} />
        <Stack.Screen name="my-bookings" options={{ title: t('booking.myBookings') }} />
        <Stack.Screen name="profile" options={{ title: '' }} />
        <Stack.Screen name="change-email" options={{ title: '' }} />
        <Stack.Screen name="authenticator" options={{ title: '' }} />
      </Stack.Protected>
    </Stack>
  );
}

function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="light" />
      <RootNavigator />
      <CaptchaHost />
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    backgroundColor: colors.ink,
  },
  text: { color: colors.cream, textAlign: 'center' },
});

// Reports crashes and unhandled errors (see src/lib/sentry.ts for the privacy rules).
export default Sentry.wrap(RootLayout);
