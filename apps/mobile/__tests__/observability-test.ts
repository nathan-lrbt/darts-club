import * as Sentry from '@sentry/react-native';
import { mobileErrorTrackingOptions } from '@/lib/observability';
import { setErrorTrackingUser } from '@/lib/sentry';

describe('mobileErrorTrackingOptions', () => {
  it('uses the shared privacy rules and leaves the release to the SDK', () => {
    const options = mobileErrorTrackingOptions('staging', 'https://k@o1.ingest.de.sentry.io/3');
    expect(options).toMatchObject({
      enabled: true,
      environment: 'staging',
      sendDefaultPii: false,
      tracesSampleRate: 0.1,
    });
    expect(options).not.toHaveProperty('release');
    expect(options.beforeSend({ user: { id: 'u', email: 'a@b.ch' } })).toEqual({
      user: { id: 'u' },
    });
  });

  it('is disabled without a DSN', () => {
    expect(mobileErrorTrackingOptions(undefined, '')).toMatchObject({
      enabled: false,
      environment: 'development',
    });
  });
});

describe('sentry setup', () => {
  it('initialises the SDK once at startup', () => {
    expect(Sentry.init).toHaveBeenCalledWith(expect.objectContaining({ sendDefaultPii: false }));
  });

  it('attaches only the user ID, and clears it', () => {
    setErrorTrackingUser('user-1');
    expect(Sentry.setUser).toHaveBeenLastCalledWith({ id: 'user-1' });
    setErrorTrackingUser(null);
    expect(Sentry.setUser).toHaveBeenLastCalledWith(null);
  });
});
