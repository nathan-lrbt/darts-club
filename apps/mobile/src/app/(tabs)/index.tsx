import { useCallback, useState } from 'react';
import { Link, useFocusEffect, useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import { HomeOverview } from '@/components/HomeOverview';
import { t } from '@/lib/i18n';
import { loyaltyApi } from '@/lib/loyalty';
import { useAuth } from '@/lib/session';

export default function HomeScreen() {
  const router = useRouter();
  const { userId } = useAuth();
  const [refreshKey, setRefreshKey] = useState(0);
  useFocusEffect(useCallback(() => setRefreshKey((k) => k + 1), []));
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title} accessibilityRole="header">
        {t('app.name')}
      </Text>
      <Text style={styles.tagline}>{t('app.tagline')}</Text>
      <HomeOverview
        api={loyaltyApi}
        userId={userId}
        refreshKey={refreshKey}
        onOpen={() => router.navigate('/loyalty')}
      />
      <View style={styles.actions}>
        <Link href="/scan" asChild>
          <Pressable accessibilityRole="button" style={styles.button}>
            <Text style={styles.buttonText}>{t('scan.title')}</Text>
          </Pressable>
        </Link>
        <Link href="/my-qr" asChild>
          <Pressable accessibilityRole="button" style={styles.button}>
            <Text style={styles.buttonText}>{t('myQr.open')}</Text>
          </Pressable>
        </Link>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  content: { padding: spacing.lg, alignItems: 'center', gap: spacing.md },
  title: {
    color: colors.gold,
    fontSize: typography.size.xl,
    fontFamily: typography.family.heading,
  },
  tagline: { color: colors.cream, fontSize: typography.size.sm, letterSpacing: 3 },
  actions: { flexDirection: 'row', gap: spacing.md, flexWrap: 'wrap', justifyContent: 'center' },
  button: {
    backgroundColor: colors.gold,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
  },
  buttonText: { color: colors.black, fontWeight: '600' },
});
