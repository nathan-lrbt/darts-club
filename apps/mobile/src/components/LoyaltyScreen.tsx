import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import { t } from '@/lib/i18n';
import { useLevelCelebration, type KeyValueStore } from '@/lib/levelCelebration';
import {
  claimErrorMessage,
  currentLevel,
  levelLabel,
  timeOfDay,
  tr,
  type Level,
  type LoyaltyApi,
  type Objective,
} from '@/lib/loyalty';
import { LevelUpModal, ProgressBar, useLoyaltyOverview } from './loyalty';

type Message = { text: string; tone: 'success' | 'error' };

export function LoyaltyScreen({
  api,
  userId,
  refreshKey,
  onShowQr,
  onOpenWallet,
  store,
}: {
  api: Pick<LoyaltyApi, 'overview' | 'claimSelfDeclared' | 'requestWitness'>;
  userId: string | null;
  refreshKey: number;
  onShowQr: () => void;
  onOpenWallet: () => void;
  store?: KeyValueStore;
}) {
  const { overview, failed, reload } = useLoyaltyOverview(api, refreshKey);
  const celebration = useLevelCelebration(userId, overview, store);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);

  const act = async (objective: Objective, action: 'claim' | 'witness') => {
    setBusy(objective.id);
    setMessage(null);
    try {
      if (action === 'claim') {
        const result = await api.claimSelfDeclared(objective.id);
        if (!result.ok) {
          setMessage({ text: claimErrorMessage('loyalty', result.error), tone: 'error' });
        } else {
          setMessage({
            text: result.completed
              ? t('loyalty.claimed')
              : t('loyalty.counted', { progress: result.progress, target: result.target }),
            tone: 'success',
          });
          if (result.level_unlocked) celebration.celebrate(result.level_unlocked);
        }
      } else {
        const result = await api.requestWitness(objective.id);
        if (!result.ok) {
          setMessage({ text: claimErrorMessage('loyalty', result.error), tone: 'error' });
        }
      }
      await reload();
    } catch {
      setMessage({ text: t('loyalty.errors.generic'), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  if (!overview) {
    return (
      <View style={styles.center}>
        {failed ? (
          <>
            <Text style={styles.error}>{t('home.loadError')}</Text>
            <Pressable
              accessibilityRole="button"
              style={styles.button}
              onPress={() => void reload()}
            >
              <Text style={styles.buttonText}>{t('myQr.retry')}</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator color={colors.gold} accessibilityLabel={t('common.loading')} />
        )}
      </View>
    );
  }

  const current = currentLevel(overview);
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.summary}>
        {current && (
          <Text style={styles.heading} accessibilityRole="header">
            {levelLabel(current)}
          </Text>
        )}
        <Text style={styles.text}>
          {t('loyalty.overall', {
            completed: overview.completed_total,
            total: overview.objectives_total,
          })}
        </Text>
        <ProgressBar value={overview.completed_total} max={overview.objectives_total} />
        <Text style={styles.muted}>
          {t('loyalty.claimsLeft', { count: overview.self_declared_left })}
        </Text>
        <Pressable accessibilityRole="button" style={styles.button} onPress={onOpenWallet}>
          <Text style={styles.buttonText}>{t('wallet.open')}</Text>
        </Pressable>
      </View>
      {message && (
        <Text
          style={[styles.message, message.tone === 'error' ? styles.error : styles.success]}
          accessibilityLiveRegion="polite"
        >
          {message.text}
        </Text>
      )}
      {overview.levels.map((level) => (
        <LevelSection
          key={level.id}
          level={level}
          busy={busy}
          claimsLeft={overview.self_declared_left}
          onAct={(o, a) => void act(o, a)}
          onShowQr={onShowQr}
        />
      ))}
      <LevelUpModal level={celebration.level} onClose={celebration.dismiss} />
    </ScrollView>
  );
}

function LevelSection({
  level,
  busy,
  claimsLeft,
  onAct,
  onShowQr,
}: {
  level: Level;
  busy: string | null;
  claimsLeft: number;
  onAct: (objective: Objective, action: 'claim' | 'witness') => void;
  onShowQr: () => void;
}) {
  return (
    <View style={[styles.level, !level.unlocked && styles.lockedLevel]}>
      <Text style={styles.levelTitle} accessibilityRole="header">
        {levelLabel(level)}
        {!level.unlocked && ` · 🔒 ${t('loyalty.locked')}`}
      </Text>
      {level.tagline && <Text style={styles.muted}>{tr(level.tagline)}</Text>}
      {level.unlocked ? (
        <Text style={styles.muted}>
          {t('loyalty.levelProgress', {
            completed: level.completed,
            total: level.objectives.length,
            threshold: level.unlock_threshold,
          })}
        </Text>
      ) : (
        <Text style={styles.muted}>{t('loyalty.lockedHint')}</Text>
      )}
      {level.objectives.map((objective) => (
        <ObjectiveRow
          key={objective.id}
          objective={objective}
          unlocked={level.unlocked}
          busy={busy === objective.id}
          claimsLeft={claimsLeft}
          onAct={onAct}
          onShowQr={onShowQr}
        />
      ))}
    </View>
  );
}

function ObjectiveRow({
  objective,
  unlocked,
  busy,
  claimsLeft,
  onAct,
  onShowQr,
}: {
  objective: Objective;
  unlocked: boolean;
  busy: boolean;
  claimsLeft: number;
  onAct: (objective: Objective, action: 'claim' | 'witness') => void;
  onShowQr: () => void;
}) {
  const open = unlocked && !objective.completed && !objective.revoke_reason;
  return (
    <View style={styles.objective} testID={`objective-${objective.id}`}>
      <View style={styles.row}>
        <Text style={[styles.text, styles.flex]}>{tr(objective.title)}</Text>
        {objective.completed && <Text style={styles.success}>✓ {t('loyalty.completed')}</Text>}
      </View>
      {objective.description && <Text style={styles.muted}>{tr(objective.description)}</Text>}
      <Text style={styles.muted}>{t(`loyalty.mode.${objective.mode}`)}</Text>
      {!objective.completed && objective.target > 1 && (
        <View style={styles.row}>
          <View style={styles.flex}>
            <ProgressBar value={objective.progress} max={objective.target} />
          </View>
          <Text style={styles.muted}>
            {t('loyalty.progress', { progress: objective.progress, target: objective.target })}
          </Text>
        </View>
      )}
      {objective.revoke_reason && (
        <Text style={styles.error}>
          {t('loyalty.revoked', { reason: objective.revoke_reason })}
        </Text>
      )}
      {open && busy && (
        <ActivityIndicator color={colors.gold} accessibilityLabel={t('common.loading')} />
      )}
      {open && !busy && objective.mode === 'self_declared' && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: claimsLeft === 0 }}
          disabled={claimsLeft === 0}
          style={[styles.button, claimsLeft === 0 && styles.disabled]}
          onPress={() => onAct(objective, 'claim')}
        >
          <Text style={styles.buttonText}>{t('loyalty.claim')}</Text>
        </Pressable>
      )}
      {open && !busy && objective.mode === 'witnessed' && objective.pending_claim && (
        <>
          <Text style={styles.text}>
            {t('loyalty.witnessPending', { time: timeOfDay(objective.pending_claim.expires_at) })}
          </Text>
          <Pressable accessibilityRole="button" style={styles.button} onPress={onShowQr}>
            <Text style={styles.buttonText}>{t('loyalty.showQr')}</Text>
          </Pressable>
        </>
      )}
      {open && !busy && objective.mode === 'witnessed' && !objective.pending_claim && (
        <Pressable
          accessibilityRole="button"
          style={styles.button}
          onPress={() => onAct(objective, 'witness')}
        >
          <Text style={styles.buttonText}>{t('loyalty.askWitness')}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  content: { padding: spacing.md, gap: spacing.md },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
    padding: spacing.lg,
    gap: spacing.md,
  },
  summary: {
    backgroundColor: colors.bottleGreen,
    borderRadius: radii.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  heading: {
    color: colors.gold,
    fontSize: typography.size.xl,
    fontFamily: typography.family.heading,
  },
  level: { gap: spacing.sm },
  lockedLevel: { opacity: 0.6 },
  levelTitle: {
    color: colors.gold,
    fontSize: typography.size.lg,
    fontFamily: typography.family.heading,
    marginTop: spacing.md,
  },
  objective: {
    backgroundColor: colors.black,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
  text: { color: colors.cream, fontSize: typography.size.md },
  muted: { color: colors.cream, opacity: 0.75, fontSize: typography.size.sm },
  message: { fontSize: typography.size.md, textAlign: 'center' },
  success: { color: colors.goldLight },
  error: { color: colors.danger },
  button: {
    alignSelf: 'flex-start',
    marginTop: spacing.xs,
    backgroundColor: colors.gold,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
  },
  disabled: { opacity: 0.5 },
  buttonText: { color: colors.black, fontWeight: '600' },
});
