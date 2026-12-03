import { baseErrorTrackingOptions, parseEnvironment } from '@dartclub/shared/observability';

/**
 * Mobile error-tracking options. The DSN is public and inlined at build time
 * (EXPO_PUBLIC_SENTRY_DSN); the environment comes from the app config. The release
 * is left to the SDK (bundle ID, version and build number), so it matches the
 * source maps uploaded by the EAS build.
 */
export function mobileErrorTrackingOptions(appEnv: string | undefined, dsn: string | undefined) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- release is dropped on purpose
  const { release, ...options } = baseErrorTrackingOptions({
    dsn: dsn || undefined,
    environment: parseEnvironment(appEnv),
    release: '',
  });
  return options;
}
