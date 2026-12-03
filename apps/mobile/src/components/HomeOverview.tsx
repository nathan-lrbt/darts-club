import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import { t } from '@/lib/i18n';
import { useLevelCelebration, type KeyValueStore } from '@/lib/levelCelebration';
import { currentLevel, levelLabel, tr, type LoyaltyApi } from '@/lib/loyalty';
import { LevelUpModal, ProgressBar, useLoyaltyOverview } from './loyalty';

/** Home card: current level, completed/total, and the next suggested objective. */
export function HomeOverview({
  api,
  userId,
  refreshKey,
  onOpen,
  store,
}: {
  api: Pick<LoyaltyApi, 'overview'>;
  userId: string | null;
  refreshKey: number;
  onOpen: () => void;
  store?: KeyValueStore;
}) {
  const { overview, failed } = useLoyaltyOverview(api, refreshKey);
  const celebration = useLevelCelebration(userId, overview, store);

  if (!overview) {
    return failed ? <Text style={styles.error}>{t('home.loadError')}</Text> : null;
  }
  const current = currentLevel(overview);
  const next = overview.next_objective;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={t('tabs.loyalty')}
      style={styles.card}
      onPress={onOpen}
    >
      <Text style={styles.label}>{t('home.progressTitle')}</Text>
      {current && <Text style={styles.heading}>{levelLabel(current)}</Text>}
      <Text style={styles.text}>
        {t('loyalty.overall', {
          completed: overview.completed_total,
          total: overview.objectives_total,
        })}
      </Text>
      <ProgressBar value={overview.completed_total} max={overview.objectives_total} />
      <View style={styles.next}>
        {next ? (
          <>
            <Text style={styles.label}>{t('loyalty.next')}</Text>
            <Text style={styles.text}>{tr(next.title)}</Text>
            {next.target > 1 && (
              <Text style={styles.muted}>
                {t('loyalty.progress', { progress: next.progress, target: next.target })}
              </Text>
            )}
          </>
        ) : (
          <Text style={styles.muted}>{t('loyalty.allDone')}</Text>
        )}
      </View>
      <LevelUpModal level={celebration.level} onClose={celebration.dismiss} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'stretch',
    backgroundColor: colors.bottleGreen,
    borderRadius: radii.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  label: { color: colors.goldLight, fontSize: typography.size.sm, letterSpacing: 1 },
  heading: {
    color: colors.gold,
    fontSize: typography.size.xl,
    fontFamily: typography.family.heading,
  },
  text: { color: colors.cream, fontSize: typography.size.md },
  muted: { color: colors.cream, opacity: 0.75, fontSize: typography.size.sm },
  next: { marginTop: spacing.sm, gap: spacing.xs },
  error: { color: colors.danger, textAlign: 'center' },
});
