import Constants from 'expo-constants';
import * as Sentry from '@sentry/react-native';
import { supabase } from '@/lib/supabase';
import { sendTestErrors, testErrorsEnabled } from '@/lib/testError';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: null } }));
jest.mock('@/lib/supabase', () => ({
  supabase: {
    functions: { invoke: jest.fn(async () => ({ data: null, error: new Error('500') })) },
  },
}));

const extra = (value: object | undefined) => {
  (Constants as { expoConfig: unknown }).expoConfig = value === undefined ? null : { extra: value };
};

describe('test errors (staging only)', () => {
  it('are available in staging builds only', () => {
    extra({ appEnv: 'staging' });
    expect(testErrorsEnabled()).toBe(true);
    extra({ appEnv: 'production' });
    expect(testErrorsEnabled()).toBe(false);
    extra(undefined);
    expect(testErrorsEnabled()).toBe(false);
  });

  it('report one error from the app and make verify-device fail on purpose', async () => {
    await sendTestErrors();
    expect(Sentry.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Sentry test error') }),
    );
    expect(supabase.functions.invoke).toHaveBeenCalledWith('verify-device', {
      body: { action: 'test_error' },
    });
  });
});
