import { Stack } from 'expo-router';
import { colors } from '@dartclub/shared/theme';
import { languageScreenLayout } from '@/components/LanguageSwitch';

export default function AuthLayout() {
  return (
    <Stack
      screenLayout={languageScreenLayout}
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
