import { Stack } from 'expo-router';
import { t } from '@/lib/i18n';
import { Sentry } from '@/lib/sentry';
import { StatusBar } from 'expo-status-bar';

function RootLayout() {
  return (
    <>
      <StatusBar style="light" />
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="my-qr" options={{ presentation: 'modal', title: t('myQr.title') }} />
        <Stack.Screen name="scan" options={{ presentation: 'modal', title: t('scan.title') }} />
        <Stack.Screen name="r/[code]" options={{ title: '' }} />
      </Stack>
    </>
  );
}

// Reports crashes and unhandled errors (see src/lib/sentry.ts for the privacy rules).
export default Sentry.wrap(RootLayout);
