import { Stack } from 'expo-router';
import { colors } from '@dartclub/shared/theme';

export default function AuthLayout() {
  return (
    <Stack
      screenOptions={{
        title: '',
        headerStyle: { backgroundColor: colors.ink },
        headerTintColor: colors.gold,
        headerShadowVisible: false,
      }}
    >
      <Stack.Screen name="sign-in" options={{ headerShown: false }} />
    </Stack>
  );
}
