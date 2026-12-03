import { useCallback, useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import { t } from '@/lib/i18n';
import {
  levelLabel,
  type LoyaltyApi,
  type LoyaltyOverview,
  type UnlockedLevel,
} from '@/lib/loyalty';

/** Loads the overview, and again whenever `refreshKey` changes (tab focus). */
export function useLoyaltyOverview(api: Pick<LoyaltyApi, 'overview'>, refreshKey: number) {
  const [overview, setOverview] = useState<LoyaltyOverview | null>(null);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    try {
      setOverview(await api.overview());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [api]);

  useEffect(() => {
    void reload();
  }, [reload, refreshKey]);

  return { overview, failed, reload };
}

export function ProgressBar({ value, max }: { value: number; max: number }) {
  const ratio = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <View
      style={styles.track}
      accessible
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max, now: Math.min(value, max) }}
    >
      <View style={[styles.fill, { width: `${Math.round(ratio * 100)}%` }]} />
    </View>
  );
}

export function LevelUpModal({
  level,
  onClose,
}: {
  level: UnlockedLevel | null;
  onClose: () => void;
}) {
  return (
    <Modal visible={level !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card} accessibilityViewIsModal>
          <Text style={styles.trophy} accessibilityElementsHidden>
            🏆
          </Text>
          <Text style={styles.title} accessibilityRole="header">
            {t('loyalty.levelUp.title')}
          </Text>
          {level && (
            <Text style={styles.body}>
              {t('loyalty.levelUp.body', { level: levelLabel(level) })}
            </Text>
          )}
          <Pressable accessibilityRole="button" style={styles.button} onPress={onClose}>
            <Text style={styles.buttonText}>{t('loyalty.levelUp.close')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.black,
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: colors.gold },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    backgroundColor: colors.bottleGreen,
    borderColor: colors.gold,
    borderWidth: 2,
    borderRadius: radii.lg,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.md,
  },
  trophy: { fontSize: typography.size.xxl },
  title: {
    color: colors.gold,
    fontSize: typography.size.xl,
    fontFamily: typography.family.heading,
  },
  body: { color: colors.cream, fontSize: typography.size.lg, textAlign: 'center' },
  button: {
    backgroundColor: colors.gold,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
  },
  buttonText: { color: colors.black, fontWeight: '600' },
});
