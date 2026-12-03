import { Link } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing } from '@dartclub/shared/theme';
import { PlaceholderScreen } from '@/components/PlaceholderScreen';
import { t } from '@/lib/i18n';

export default function HomeScreen() {
  return (
    <View style={styles.container}>
      <PlaceholderScreen titleKey="tabs.home" />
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
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.ink },
  actions: { padding: spacing.lg, alignItems: 'center', gap: spacing.md },
  button: {
    backgroundColor: colors.gold,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
  },
  buttonText: { color: colors.black, fontWeight: '600' },
});
