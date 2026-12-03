import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';
import { mobileErrorTrackingOptions } from './observability';

const appEnv = (Constants.expoConfig?.extra as { appEnv?: string } | undefined)?.appEnv;

Sentry.init(mobileErrorTrackingOptions(appEnv, process.env.EXPO_PUBLIC_SENTRY_DSN));

/** Attach only the opaque user ID (or clear it on sign-out). */
export function setErrorTrackingUser(userId: string | null): void {
  Sentry.setUser(userId ? { id: userId } : null);
}

export { Sentry };
