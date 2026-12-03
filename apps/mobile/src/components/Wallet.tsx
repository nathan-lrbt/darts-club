import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import { t } from '@/lib/i18n';
import { tr } from '@/lib/loyalty';
import {
  formatDay,
  lastValidDay,
  type RewardsApi,
  type Wallet,
  type WalletItem,
} from '@/lib/rewards';
import { formatDate } from '@/lib/validation';

/** Loads the wallet, and again whenever `refreshKey` changes (screen focus). */
export function useWallet(api: Pick<RewardsApi, 'wallet'>, refreshKey: number) {
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    try {
      setWallet(await api.wallet());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [api]);

  useEffect(() => {
    void reload();
  }, [reload, refreshKey]);

  return { wallet, failed, reload };
}

type Section = 'available' | 'redeemed' | 'expired';

function voucherLine(item: WalletItem, section: Section): string | null {
  if (section === 'redeemed' && item.redeemed_at) {
    return t('wallet.redeemedOn', { date: formatDate(new Date(item.redeemed_at)) });
  }
  if (section === 'expired' && item.expires_at) {
    return t('wallet.expiredOn', { date: lastValidDay(item.expires_at) });
  }
  if (section === 'available' && item.available_from) {
    return t('wallet.availableFrom', { date: formatDay(item.available_from) });
  }
  if (section === 'available' && item.expires_at) {
    return t('wallet.validUntil', { date: lastValidDay(item.expires_at) });
  }
  return null;
}

function Voucher({ item, section }: { item: WalletItem; section: Section }) {
  const line = voucherLine(item, section);
  return (
    <View
      style={[styles.voucher, section !== 'available' && styles.used]}
      testID={`voucher-${item.id}`}
    >
      <Text style={styles.text}>{tr(item.title)}</Text>
      {item.description && <Text style={styles.muted}>{tr(item.description)}</Text>}
      {line && <Text style={styles.muted}>{line}</Text>}
      {section === 'available' && item.alcohol_category !== 'none' && (
        <Text style={styles.muted}>{t('wallet.alcohol')}</Text>
      )}
    </View>
  );
}

/** Vouchers grouped into available, used and expired. */
export function WalletScreen({
  api,
  refreshKey,
  onShowQr,
}: {
  api: Pick<RewardsApi, 'wallet'>;
  refreshKey: number;
  onShowQr: () => void;
}) {
  const { wallet, failed, reload } = useWallet(api, refreshKey);

  if (!wallet) {
    return (
      <View style={styles.center}>
        {failed ? (
          <>
            <Text style={styles.error}>{t('wallet.loadError')}</Text>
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

  const empty = !wallet.available.length && !wallet.redeemed.length && !wallet.expired.length;
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {empty ? (
        <Text style={styles.text}>{t('wallet.empty')}</Text>
      ) : (
        (['available', 'redeemed', 'expired'] as const).map((section) => (
          <View key={section} style={styles.section}>
            <Text style={styles.heading} accessibilityRole="header">
              {t(`wallet.${section}`)}
            </Text>
            {wallet[section].length ? (
              wallet[section].map((item) => <Voucher key={item.id} item={item} section={section} />)
            ) : (
              <Text style={styles.muted}>{t('wallet.noneHere')}</Text>
            )}
            {section === 'available' && wallet.available.length > 0 && (
              <>
                <Text style={styles.muted}>{t('wallet.howTo')}</Text>
                <Pressable accessibilityRole="button" style={styles.button} onPress={onShowQr}>
                  <Text style={styles.buttonText}>{t('loyalty.showQr')}</Text>
                </Pressable>
              </>
            )}
          </View>
        ))
      )}
    </ScrollView>
  );
}

/** Badges and statuses (e.g. 1205 VIP) for the profile. */
export function ProfileBadges({
  api,
  refreshKey,
}: {
  api: Pick<RewardsApi, 'wallet'>;
  refreshKey: number;
}) {
  const { wallet, failed } = useWallet(api, refreshKey);
  if (!wallet) {
    return failed ? <Text style={styles.error}>{t('wallet.loadError')}</Text> : null;
  }
  const items = [...wallet.statuses, ...wallet.badges];
  return (
    <View style={styles.badges}>
      <Text style={styles.heading} accessibilityRole="header">
        {t('wallet.badges')}
      </Text>
      {items.length ? (
        <View style={styles.chips}>
          {wallet.statuses.map((s) => (
            <Text key={s.id} style={[styles.chip, styles.status]}>
              ★ {tr(s.title)}
            </Text>
          ))}
          {wallet.badges.map((b) => (
            <Text key={b.id} style={styles.chip}>
              {tr(b.title)}
            </Text>
          ))}
        </View>
      ) : (
        <Text style={styles.muted}>{t('wallet.noBadges')}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  content: { padding: spacing.md, gap: spacing.lg },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
    padding: spacing.lg,
    gap: spacing.md,
  },
  section: { gap: spacing.sm },
  heading: {
    color: colors.gold,
    fontSize: typography.size.lg,
    fontFamily: typography.family.heading,
  },
  voucher: {
    backgroundColor: colors.bottleGreen,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  used: { backgroundColor: colors.black, opacity: 0.7 },
  text: { color: colors.cream, fontSize: typography.size.md },
  muted: { color: colors.cream, opacity: 0.75, fontSize: typography.size.sm },
  error: { color: colors.danger, textAlign: 'center' },
  button: {
    alignSelf: 'flex-start',
    backgroundColor: colors.gold,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
  },
  buttonText: { color: colors.black, fontWeight: '600' },
  badges: { gap: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    color: colors.cream,
    borderColor: colors.gold,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  status: { backgroundColor: colors.gold, color: colors.black, fontWeight: '600' },
});
