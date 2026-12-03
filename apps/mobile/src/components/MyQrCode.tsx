import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { theme } from '@dartclub/shared/theme';
import type { PlayerQrToken } from '@/lib/api';
import { t } from '@/lib/i18n';

/** Refresh this long before expiry, so a code is never shown expired. */
export const REFRESH_MARGIN_MS = 15_000;
const MIN_REFRESH_MS = 5_000;

type State = { status: 'loading' } | { status: 'ready'; token: string } | { status: 'error' };

export function MyQrCode({ fetchToken }: { fetchToken: () => Promise<PlayerQrToken> }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    try {
      const { token, expiresAt } = await fetchToken();
      if (!mounted.current) return;
      setState({ status: 'ready', token });
      const delay = Math.max(MIN_REFRESH_MS, expiresAt.getTime() - Date.now() - REFRESH_MARGIN_MS);
      timer.current = setTimeout(() => void load(), delay);
    } catch {
      if (mounted.current) setState({ status: 'error' });
    }
  }, [fetchToken]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  return (
    <View style={styles.container}>
      {state.status === 'loading' && (
        <ActivityIndicator color={theme.colors.gold} accessibilityLabel={t('common.loading')} />
      )}
      {state.status === 'ready' && (
        <>
          <View style={styles.qr} testID="player-qr">
            <QRCode
              value={state.token}
              size={240}
              backgroundColor={theme.colors.white}
              color={theme.colors.black}
            />
          </View>
          <Text style={styles.hint}>{t('myQr.hint')}</Text>
        </>
      )}
      {state.status === 'error' && (
        <>
          <Text style={styles.hint}>{t('myQr.error')}</Text>
          <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.button}>
            <Text style={styles.buttonText}>{t('myQr.retry')}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.ink,
    padding: 24,
  },
  qr: { padding: 16, backgroundColor: theme.colors.white, borderRadius: 12 },
  hint: { color: theme.colors.cream, marginTop: 24, textAlign: 'center', fontSize: 16 },
  button: {
    marginTop: 16,
    paddingHorizontal: 24,
    paddingVertical: 12,
    backgroundColor: theme.colors.gold,
    borderRadius: 8,
  },
  buttonText: { color: theme.colors.black, fontWeight: '600' },
});
