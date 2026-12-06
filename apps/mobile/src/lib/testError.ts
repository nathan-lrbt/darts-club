import Constants from 'expo-constants';
import { Sentry } from './sentry';
import { supabase } from './supabase';

/**
 * Staging builds only (task 1.13): one tap sends a test error from the app and makes
 * verify-device fail on purpose, so both reach Sentry, redacted. The email in the
 * message checks the redaction.
 */
export function testErrorsEnabled(): boolean {
  return (Constants.expoConfig?.extra as { appEnv?: string } | undefined)?.appEnv === 'staging';
}

export async function sendTestErrors(): Promise<void> {
  Sentry.captureException(new Error('Sentry test error from the app (test@example.test)'));
  // Answers 500 by design: the function reports its own error.
  await supabase.functions.invoke('verify-device', { body: { action: 'test_error' } });
}
