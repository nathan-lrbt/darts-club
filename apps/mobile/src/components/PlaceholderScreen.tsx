import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, typography } from '@dartclub/shared/theme';
import { t } from '@/lib/i18n';

/** Temporary screen body used by the tabs until their features are built. */
export function PlaceholderScreen({ titleKey }: { titleKey: string }) {
  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t(titleKey)}
      </Text>
      <Text style={styles.tagline}>{t('app.tagline')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.ink,
  },
  title: {
    color: colors.gold,
    fontSize: typography.size.xl,
    fontFamily: typography.family.heading,
  },
  tagline: { color: colors.cream, fontSize: typography.size.sm, letterSpacing: 3 },
});
