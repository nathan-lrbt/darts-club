import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import type { CheckInResult } from '@/lib/api';
import { t } from '@/lib/i18n';
import { parseScannedCode } from '@/lib/scanCodes';

type Outcome = { key: string; tone: 'success' | 'info' | 'error' };
type State = { status: 'scanning' } | { status: 'busy' } | { status: 'done'; outcome: Outcome };

export function checkInOutcome(result: CheckInResult): Outcome {
  if (result.ok) {
    return result.status === 'checked_in'
      ? { key: 'scan.welcome', tone: 'success' }
      : { key: 'scan.already', tone: 'info' };
  }
  switch (result.error) {
    case 'closed':
      return { key: 'scan.closed', tone: 'error' };
    case 'rate_limited':
      return { key: 'scan.rateLimited', tone: 'error' };
    default:
      return { key: 'scan.stale', tone: 'error' };
  }
}

export function ScanScreen({
  knownHosts,
  checkIn,
  onResource,
  onPlayer,
}: {
  knownHosts: readonly string[];
  checkIn: (token: string) => Promise<CheckInResult>;
  onResource: (code: string) => void;
  /** Another player's code: confirm their witness requests. */
  onPlayer?: (token: string) => void;
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const [state, setState] = useState<State>({ status: 'scanning' });
  // The camera reports the same code many times a second: handle one at a time.
  const handling = useRef(false);

  const finish = (outcome: Outcome) => {
    setState({ status: 'done', outcome });
  };

  const onScanned = async ({ data }: BarcodeScanningResult) => {
    if (handling.current) return;
    handling.current = true;
    const code = parseScannedCode(data, knownHosts);
    switch (code.type) {
      case 'venue':
        setState({ status: 'busy' });
        try {
          finish(checkInOutcome(await checkIn(code.token)));
        } catch {
          finish({ key: 'scan.error', tone: 'error' });
        }
        return;
      case 'resource':
        onResource(code.code);
        return;
      case 'player':
        if (onPlayer) onPlayer(code.token);
        else finish({ key: 'scan.player', tone: 'info' });
        return;
      default:
        finish({ key: 'scan.unknown', tone: 'error' });
    }
  };

  const again = () => {
    handling.current = false;
    setState({ status: 'scanning' });
  };

  if (!permission) return <View style={styles.container} />;
  if (!permission.granted) {
    return (
      <View style={styles.container}>
        <Text style={styles.message}>{t('scan.permission')}</Text>
        <Pressable
          accessibilityRole="button"
          style={styles.button}
          onPress={() => void requestPermission()}
        >
          <Text style={styles.buttonText}>{t('scan.grant')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {state.status === 'scanning' && (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={(result) => void onScanned(result)}
          testID="camera"
        />
      )}
      {state.status === 'busy' && (
        <ActivityIndicator color={colors.gold} accessibilityLabel={t('common.loading')} />
      )}
      {state.status === 'done' && (
        <>
          <Text
            style={[styles.message, styles[state.outcome.tone]]}
            accessibilityLiveRegion="polite"
          >
            {t(state.outcome.key)}
          </Text>
          <Pressable accessibilityRole="button" style={styles.button} onPress={again}>
            <Text style={styles.buttonText}>{t('scan.again')}</Text>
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
    backgroundColor: colors.ink,
    padding: spacing.lg,
  },
  message: { color: colors.cream, fontSize: typography.size.lg, textAlign: 'center' },
  success: { color: colors.goldLight },
  info: { color: colors.cream },
  error: { color: colors.danger },
  button: {
    marginTop: spacing.lg,
    backgroundColor: colors.gold,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
  },
  buttonText: { color: colors.black, fontWeight: '600' },
});
