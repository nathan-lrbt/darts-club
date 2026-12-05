import { render, screen } from '@testing-library/react-native';
import { act } from 'react';
import { Text } from 'react-native';
import * as Sentry from '@sentry/react-native';
import type { Session } from '@supabase/supabase-js';
import {
  AuthProvider,
  defaultSessionDeps,
  useAuth,
  type AuthContextValue,
  type SessionDeps,
} from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { AuthFlowError } from '@/lib/authErrors';

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: jest.fn(), onAuthStateChange: jest.fn() },
    rpc: jest.fn(),
    functions: { invoke: jest.fn() },
  },
}));

const session = (id = 'user-1') =>
  ({ user: { id, email: `${id}@example.test` } }) as unknown as Session;

function setup(overrides: Partial<SessionDeps> = {}) {
  let emit: (event: string, s: Session | null) => void = () => {};
  const deps: SessionDeps = {
    getSession: jest.fn(async () => session()),
    onChange: jest.fn((listener) => {
      emit = listener;
      return jest.fn();
    }),
    sessionStatus: jest.fn(async () => ({ verified: false })),
    needsAuthenticator: jest.fn(async () => false),
    trustThisDevice: jest.fn(async () => false),
    signOut: jest.fn(async () => {}),
    ...overrides,
  };
  let ctx: AuthContextValue | null = null;
  function Probe() {
    ctx = useAuth();
    return <Text testID="status">{ctx.status}</Text>;
  }
  return {
    deps,
    ui: (
      <AuthProvider deps={deps}>
        <Probe />
      </AuthProvider>
    ),
    emit: async (event: string, s: Session | null) => {
      await act(async () => {
        emit(event, s);
        jest.runOnlyPendingTimers();
      });
    },
    ctx: () => ctx!,
  };
}

const status = () => screen.getByTestId('status').props.children;

describe('AuthProvider', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('starts loading, then is signed out without a session', async () => {
    const s = setup();
    await render(s.ui);
    expect(status()).toBe('loading');
    await s.emit('INITIAL_SESSION', null);
    expect(status()).toBe('signedOut');
    expect(Sentry.setUser).toHaveBeenLastCalledWith(null);
  });

  it('is ready for a verified session and tags errors with the user ID only', async () => {
    const s = setup({ sessionStatus: jest.fn(async () => ({ verified: true })) });
    await render(s.ui);
    await s.emit('SIGNED_IN', session());
    expect(status()).toBe('ready');
    expect(s.ctx().userId).toBe('user-1');
    expect(s.ctx().email).toBe('user-1@example.test');
    expect(s.deps.trustThisDevice).not.toHaveBeenCalled();
    expect(Sentry.setUser).toHaveBeenLastCalledWith({ id: 'user-1' });
  });

  it('uses the trusted-device check before asking for a code', async () => {
    const trusted = setup({ trustThisDevice: jest.fn(async () => true) });
    await render(trusted.ui);
    await trusted.emit('INITIAL_SESSION', session());
    expect(status()).toBe('ready');
    expect(trusted.deps.trustThisDevice).toHaveBeenCalledWith('user-1');
  });

  it('asks for the authenticator instead of a device check when the account has one', async () => {
    const s = setup({ needsAuthenticator: jest.fn(async () => true) });
    await render(s.ui);
    (Sentry.setUser as jest.Mock).mockClear();
    await s.emit('SIGNED_IN', session());
    expect(status()).toBe('verifyAuthenticator');
    expect(s.deps.trustThisDevice).not.toHaveBeenCalled();
    expect(Sentry.setUser).not.toHaveBeenCalled();
  });

  it('asks for the device code when the device is not trusted', async () => {
    const s = setup();
    await render(s.ui);
    await s.emit('SIGNED_IN', { user: { id: 'u' } } as unknown as Session);
    expect(status()).toBe('verifyDevice');
    expect(s.ctx().email).toBeNull();
  });

  it('is offline when the status cannot be checked, and refresh retries', async () => {
    const sessionStatus = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ verified: true });
    const s = setup({ sessionStatus });
    await render(s.ui);
    await s.emit('INITIAL_SESSION', session());
    expect(status()).toBe('offline');
    await act(async () => s.ctx().refresh());
    expect(status()).toBe('ready');
  });

  it('signs out a session the server refuses, instead of looking offline', async () => {
    const revoked = [
      { trustThisDevice: jest.fn().mockRejectedValue(new AuthFlowError('not_authorized')) },
      { sessionStatus: jest.fn().mockRejectedValue({ code: 'PGRST303', message: 'JWT expired' }) },
    ];
    for (const overrides of revoked) {
      const s = setup({ ...overrides, signOut: jest.fn().mockRejectedValue(new Error('x')) });
      const { unmount } = await render(s.ui);
      await s.emit('INITIAL_SESSION', session());
      expect(status()).toBe('signedOut');
      expect(s.deps.signOut).toHaveBeenCalled();
      expect(Sentry.setUser).toHaveBeenLastCalledWith(null);
      await unmount();
    }
  });

  it('stays offline for other errors, without signing out', async () => {
    const s = setup({
      trustThisDevice: jest.fn().mockRejectedValue(new AuthFlowError('server_error')),
    });
    await render(s.ui);
    await s.emit('INITIAL_SESSION', session());
    expect(status()).toBe('offline');
    expect(s.deps.signOut).not.toHaveBeenCalled();
  });

  it('ignores token refreshes and profile updates', async () => {
    const s = setup();
    await render(s.ui);
    await s.emit('TOKEN_REFRESHED', session());
    await s.emit('USER_UPDATED', session());
    expect(status()).toBe('loading');
    expect(s.deps.sessionStatus).not.toHaveBeenCalled();
  });

  it('holds redirects until released', async () => {
    const s = setup();
    await render(s.ui);
    await s.emit('INITIAL_SESSION', null);
    let release: () => void = () => {};
    await act(async () => {
      release = s.ctx().holdRedirects();
    });
    await s.emit('SIGNED_IN', session());
    expect(status()).toBe('signedOut');
    release();
    await s.emit('SIGNED_IN', session());
    expect(status()).toBe('verifyDevice');
  });

  it('keeps only the latest evaluation when checks overlap', async () => {
    let resolveFirst: (v: { verified: boolean }) => void = () => {};
    const sessionStatus = jest
      .fn()
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockResolvedValue({ verified: true });
    const s = setup({ sessionStatus });
    await render(s.ui);
    await s.emit('SIGNED_IN', session());
    await s.emit('SIGNED_OUT', null);
    expect(status()).toBe('signedOut');
    await act(async () => resolveFirst({ verified: true }));
    expect(status()).toBe('signedOut');
  });

  it('unsubscribes when unmounted', async () => {
    const unsubscribe = jest.fn();
    const s = setup({ onChange: jest.fn(() => unsubscribe) });
    const { unmount } = await render(s.ui);
    await act(async () => unmount());
    expect(unsubscribe).toHaveBeenCalled();
  });

  it('useAuth requires the provider', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    function Orphan() {
      useAuth();
      return null;
    }
    await expect(render(<Orphan />)).rejects.toThrow('useAuth must be used inside AuthProvider');
  });
});

describe('defaultSessionDeps', () => {
  it('reads the stored session and subscribes to auth changes', async () => {
    const auth = supabase.auth as unknown as {
      getSession: jest.Mock;
      onAuthStateChange: jest.Mock;
    };
    auth.getSession.mockResolvedValueOnce({ data: { session: session() } });
    await expect(defaultSessionDeps.getSession()).resolves.toEqual(session());

    const unsubscribe = jest.fn();
    auth.onAuthStateChange.mockReturnValueOnce({ data: { subscription: { unsubscribe } } });
    const listener = jest.fn();
    expect(defaultSessionDeps.onChange(listener)).toBe(unsubscribe);
    expect(auth.onAuthStateChange).toHaveBeenCalledWith(listener);
  });
});
