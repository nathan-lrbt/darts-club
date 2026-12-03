import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import { t } from '@/lib/i18n';
import { claimErrorMessage, tr, type LoyaltyApi, type PendingClaim } from '@/lib/loyalty';

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; nickname: string | null; claims: PendingClaim[] };

/** After scanning another player's QR code: confirm their pending witness requests. */
export function WitnessScreen({
  token,
  api,
  onDone,
}: {
  token: string;
  api: Pick<LoyaltyApi, 'witnessLookup' | 'witnessConfirm'>;
  onDone: () => void;
}) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let next: State;
      try {
        const result = await api.witnessLookup(token);
        next = result.ok
          ? { status: 'ready', nickname: result.nickname, claims: result.claims }
          : { status: 'error', message: claimErrorMessage('witness', result.error) };
      } catch {
        next = { status: 'error', message: t('witness.errors.generic') };
      }
      if (!cancelled) setState(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [api, token]);

  const confirm = async (claim: PendingClaim) => {
    setBusy(claim.claim_id);
    let text: string;
    try {
      const result = await api.witnessConfirm(claim.claim_id);
      text = result.ok ? t('witness.confirmed') : claimErrorMessage('witness', result.error);
    } catch {
      text = t('witness.errors.generic');
    }
    setDone((d) => ({ ...d, [claim.claim_id]: text }));
    setBusy(null);
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.heading} accessibilityRole="header">
        {t('witness.title')}
      </Text>
      {state.status === 'loading' && (
        <ActivityIndicator color={colors.gold} accessibilityLabel={t('common.loading')} />
      )}
      {state.status === 'error' && <Text style={styles.error}>{state.message}</Text>}
      {state.status === 'ready' && (
        <>
          <Text style={styles.text}>
            {state.claims.length
              ? t('witness.intro', { name: state.nickname ?? t('witness.someone') })
              : t('witness.none')}
          </Text>
          {state.claims.map((claim) => (
            <View key={claim.claim_id} style={styles.claim}>
              <Text style={styles.text}>{tr(claim.title)}</Text>
              {done[claim.claim_id] ? (
                <Text style={styles.result} accessibilityLiveRegion="polite">
                  {done[claim.claim_id]}
                </Text>
              ) : busy === claim.claim_id ? (
                <ActivityIndicator color={colors.gold} accessibilityLabel={t('common.loading')} />
              ) : (
                <Pressable
                  accessibilityRole="button"
                  style={styles.button}
                  onPress={() => void confirm(claim)}
                >
                  <Text style={styles.buttonText}>{t('witness.confirm')}</Text>
                </Pressable>
              )}
            </View>
          ))}
        </>
      )}
      <Pressable accessibilityRole="button" style={styles.secondary} onPress={onDone}>
        <Text style={styles.secondaryText}>{t('witness.done')}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  content: { padding: spacing.lg, gap: spacing.md },
  heading: {
    color: colors.gold,
    fontSize: typography.size.xl,
    fontFamily: typography.family.heading,
  },
  text: { color: colors.cream, fontSize: typography.size.md },
  error: { color: colors.danger, fontSize: typography.size.md },
  result: { color: colors.goldLight, fontSize: typography.size.md },
  claim: {
    backgroundColor: colors.black,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  button: {
    alignSelf: 'flex-start',
    backgroundColor: colors.gold,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
  },
  buttonText: { color: colors.black, fontWeight: '600' },
  secondary: { alignSelf: 'center', padding: spacing.md },
  secondaryText: { color: colors.cream, textDecorationLine: 'underline' },
});
