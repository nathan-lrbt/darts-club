import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import type { ResourceSummary } from '@/lib/api';
import { t } from '@/lib/i18n';

type State =
  | { status: 'loading' }
  | { status: 'notFound' }
  | { status: 'error' }
  | { status: 'ready'; resource: ResourceSummary; checkedIn: boolean };

/** Screen behind a lane/table sticker link: /r/<code>. Requires a check-in first. */
export function ResourceScreen({
  code,
  fetchResource,
  fetchStatus,
  onScanCheckIn,
}: {
  code: string;
  fetchResource: (code: string) => Promise<ResourceSummary | null>;
  fetchStatus: () => Promise<{ checkedIn: boolean }>;
  onScanCheckIn: () => void;
}) {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    Promise.all([fetchResource(code), fetchStatus()])
      .then(([resource, status]) => {
        if (!active) return;
        setState(
          resource
            ? { status: 'ready', resource, checkedIn: status.checkedIn }
            : { status: 'notFound' },
        );
      })
      .catch(() => active && setState({ status: 'error' }));
    return () => {
      active = false;
    };
  }, [code, fetchResource, fetchStatus]);

  if (state.status === 'loading') {
    return (
      <View style={styles.container}>
        <ActivityIndicator color={colors.gold} accessibilityLabel={t('common.loading')} />
      </View>
    );
  }
  if (state.status !== 'ready') {
    return (
      <View style={styles.container}>
        <Text style={styles.message}>
          {t(state.status === 'notFound' ? 'resource.notFound' : 'scan.error')}
        </Text>
      </View>
    );
  }
  const { resource, checkedIn } = state;
  const title = t(resource.type === 'table' ? 'resource.table' : 'resource.lane', {
    name: resource.name,
  });
  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <Text style={styles.message}>
        {t(checkedIn ? 'resource.ready' : 'resource.checkInFirst')}
      </Text>
      {!checkedIn && (
        <Pressable accessibilityRole="button" style={styles.button} onPress={onScanCheckIn}>
          <Text style={styles.buttonText}>{t('scan.title')}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    backgroundColor: colors.ink,
    padding: spacing.lg,
  },
  title: {
    color: colors.gold,
    fontSize: typography.size.xl,
    fontFamily: typography.family.heading,
  },
  message: { color: colors.cream, fontSize: typography.size.md, textAlign: 'center' },
  button: {
    backgroundColor: colors.gold,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
  },
  buttonText: { color: colors.black, fontWeight: '600' },
});
