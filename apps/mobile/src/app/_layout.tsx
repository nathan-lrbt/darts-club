import { Stack } from 'expo-router';
import { Sentry } from '@/lib/sentry';
import { StatusBar } from 'expo-status-bar';

function RootLayout() {
  return (
    <>
      <StatusBar style="light" />
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      </Stack>
    </>
  );
}

// Reports crashes and unhandled errors (see src/lib/sentry.ts for the privacy rules).
export default Sentry.wrap(RootLayout);
