import { FunctionsHttpError } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import * as auth from '@/lib/auth';
import { verifiedAuthenticator, verifyWithAuthenticator } from '@/lib/authenticator';
import { captchaToken } from '@/lib/captcha';
import { AuthFlowError } from '@/lib/authErrors';
import { LEGAL_VERSIONS } from '@/lib/legal';
import { secureStorage } from '@/lib/secureStorage';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/captcha', () => ({ captchaToken: jest.fn(async () => 'tok') }));

jest.mock('@/lib/authenticator', () => ({
  verifiedAuthenticator: jest.fn(async () => null),
  verifyWithAuthenticator: jest.fn(async () => undefined),
}));

jest.mock('@/lib/supabase', () => {
  const eq = jest.fn();
  return {
    supabase: {
      auth: {
        signInWithPassword: jest.fn(),
        signUp: jest.fn(),
        verifyOtp: jest.fn(),
        resend: jest.fn(),
        resetPasswordForEmail: jest.fn(),
        updateUser: jest.fn(),
        signOut: jest.fn(),
        getClaims: jest.fn(),
      },
      functions: { invoke: jest.fn() },
      rpc: jest.fn(),
      from: jest.fn(() => ({ delete: () => ({ eq }) })),
      __eq: eq,
    },
  };
});

const a = supabase.auth as unknown as Record<string, jest.Mock>;
const invoke = supabase.functions.invoke as jest.Mock;
const rpc = supabase.rpc as jest.Mock;
const deleteEq = (supabase as unknown as { __eq: jest.Mock }).__eq;
const ok = { error: null };
const fail = new Error('auth failed');
const label = `${Platform.OS} ${String(Platform.Version)}`;

beforeEach(() => jest.clearAllMocks());

describe('password flows', () => {
  it('signs in with a trimmed email', async () => {
    a.signInWithPassword!.mockResolvedValueOnce(ok);
    await auth.signIn(' pia@example.test ', 'pw');
    expect(a.signInWithPassword).toHaveBeenCalledWith({
      email: 'pia@example.test',
      password: 'pw',
      options: { captchaToken: 'tok' },
    });
    a.signInWithPassword!.mockResolvedValueOnce({ error: fail });
    await expect(auth.signIn('e', 'p')).rejects.toBe(fail);
  });

  it('signs up with the profile data, language and accepted versions', async () => {
    a.signUp!.mockResolvedValueOnce(ok);
    await auth.signUp({
      firstName: ' Pia ',
      lastName: 'Rossi',
      email: 'pia@example.test ',
      password: 'correct horse',
      birthdate: '31.12.2000',
      phone: ' ',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    expect(a.signUp).toHaveBeenCalledWith({
      email: 'pia@example.test',
      password: 'correct horse',
      options: {
        captchaToken: 'tok',
        data: {
          first_name: 'Pia',
          last_name: 'Rossi',
          birthdate: '2000-12-31',
          phone: null,
          language: 'fr',
          terms_version: LEGAL_VERSIONS.terms,
          privacy_version: LEGAL_VERSIONS.privacy,
        },
      },
    });
    a.signUp!.mockResolvedValueOnce({ error: fail });
    await expect(
      auth.signUp({
        firstName: '',
        lastName: '',
        email: '',
        password: '',
        birthdate: '',
        phone: '+41',
        acceptTerms: true,
        acceptPrivacy: true,
      }),
    ).rejects.toBe(fail);
  });

  it('confirms sign-up and resends the code', async () => {
    a.verifyOtp!.mockResolvedValueOnce(ok).mockResolvedValueOnce({ error: fail });
    await auth.confirmSignUp('pia@example.test', ' 123456 ');
    expect(a.verifyOtp).toHaveBeenCalledWith({
      email: 'pia@example.test',
      token: '123456',
      type: 'email',
    });
    await expect(auth.confirmSignUp('e', '1')).rejects.toBe(fail);

    a.resend!.mockResolvedValueOnce(ok).mockResolvedValueOnce({ error: fail });
    await auth.resendSignUp(' pia@example.test');
    expect(a.resend).toHaveBeenCalledWith({
      type: 'signup',
      email: 'pia@example.test',
      options: { captchaToken: 'tok' },
    });
    await expect(auth.resendSignUp('e')).rejects.toBe(fail);
  });

  it('resets a password with the emailed code', async () => {
    a.resetPasswordForEmail!.mockResolvedValueOnce(ok).mockResolvedValueOnce({ error: fail });
    await auth.requestPasswordReset(' pia@example.test ');
    expect(a.resetPasswordForEmail).toHaveBeenCalledWith('pia@example.test', {
      captchaToken: 'tok',
    });
    await expect(auth.requestPasswordReset('e')).rejects.toBe(fail);

    a.verifyOtp!.mockResolvedValueOnce(ok).mockResolvedValueOnce({ error: fail });
    await auth.verifyResetCode('pia@example.test', '654321');
    expect(a.verifyOtp).toHaveBeenCalledWith({
      email: 'pia@example.test',
      token: '654321',
      type: 'recovery',
    });
    await expect(auth.verifyResetCode('e', '1')).rejects.toBe(fail);

    a.updateUser!.mockResolvedValueOnce(ok).mockResolvedValueOnce({ error: fail });
    await auth.setNewPassword('new password!');
    expect(a.updateUser).toHaveBeenCalledWith({ password: 'new password!' });
    await expect(auth.setNewPassword('x')).rejects.toBe(fail);
  });
});

describe('device verification', () => {
  const key = 'dartclub.deviceTrust.user-1';

  it('reads the session status', async () => {
    rpc
      .mockResolvedValueOnce({ data: { verified: true }, error: null })
      .mockResolvedValueOnce({ data: null, error: fail });
    await expect(auth.sessionStatus()).resolves.toEqual({ verified: true });
    expect(rpc).toHaveBeenCalledWith('my_session_status');
    await expect(auth.sessionStatus()).rejects.toBe(fail);
  });

  it('sends the stored trust token and keeps any new one', async () => {
    await secureStorage.setItem(key, 'old-token');
    invoke.mockResolvedValueOnce({ data: { status: 'verified' }, error: null });
    await expect(auth.trustThisDevice('user-1')).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith('verify-device', {
      body: { action: 'trust', token: 'old-token', label },
    });

    await secureStorage.removeItem(key);
    invoke.mockResolvedValueOnce({
      data: { status: 'verified', trustToken: 'new-token' },
      error: null,
    });
    await auth.trustThisDevice('user-1');
    expect(invoke.mock.calls[1][1].body.token).toBeUndefined();
    await expect(secureStorage.getItem(key)).resolves.toBe('new-token');

    invoke.mockResolvedValueOnce({ data: { status: 'untrusted' }, error: null });
    await expect(auth.trustThisDevice('user-1')).resolves.toBe(false);
  });

  it('requests and verifies a code, storing the trust token', async () => {
    invoke.mockResolvedValueOnce({ data: { status: 'code_sent' }, error: null });
    await auth.requestDeviceCode();
    expect(invoke).toHaveBeenCalledWith('verify-device', {
      body: { action: 'request', captchaToken: 'tok' },
    });

    invoke.mockResolvedValueOnce({ data: { status: 'verified', trustToken: 'tt' }, error: null });
    await auth.verifyDeviceCode('user-2', ' 123456 ');
    expect(invoke).toHaveBeenLastCalledWith('verify-device', {
      body: { action: 'verify', code: '123456', label },
    });
    await expect(secureStorage.getItem('dartclub.deviceTrust.user-2')).resolves.toBe('tt');

    invoke.mockResolvedValueOnce({ data: { status: 'verified' }, error: null });
    await auth.verifyDeviceCode('user-3', '123456');
    await expect(secureStorage.getItem('dartclub.deviceTrust.user-3')).resolves.toBeNull();
  });

  it('turns function refusals into AuthFlowError with details', async () => {
    const context = { json: async () => ({ error: 'invalid', attemptsLeft: 3 }) };
    invoke.mockResolvedValueOnce({ data: null, error: new FunctionsHttpError(context) });
    const error = await auth.verifyDeviceCode('u', '000000').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthFlowError);
    expect([(error as AuthFlowError).code, (error as AuthFlowError).details]).toEqual([
      'invalid',
      { attemptsLeft: 3 },
    ]);

    const unreadable = { json: async () => Promise.reject(new Error('no body')) };
    invoke.mockResolvedValueOnce({ data: null, error: new FunctionsHttpError(unreadable) });
    await expect(auth.requestDeviceCode()).rejects.toMatchObject({ code: 'server_error' });

    invoke.mockResolvedValueOnce({ data: null, error: fail });
    await expect(auth.requestDeviceCode()).rejects.toBe(fail);
  });
});

describe('re-authentication and email change', () => {
  it('signs in again, ends the previous session and emails a code', async () => {
    (captchaToken as jest.Mock).mockResolvedValueOnce('t1').mockResolvedValueOnce('t2');
    a.getClaims!.mockResolvedValueOnce({ data: { claims: { session_id: 'old-session' } } });
    a.signInWithPassword!.mockResolvedValueOnce(ok);
    rpc.mockResolvedValueOnce(ok);
    invoke.mockResolvedValueOnce({ data: { status: 'code_sent' }, error: null });
    await expect(auth.startReauthentication('pia@example.test', 'pw')).resolves.toBe('email');
    // A fresh single-use token for each protected request.
    expect(a.signInWithPassword).toHaveBeenCalledWith({
      email: 'pia@example.test',
      password: 'pw',
      options: { captchaToken: 't1' },
    });
    expect(rpc).toHaveBeenCalledWith('end_my_other_session', { p_session: 'old-session' });
    expect(invoke).toHaveBeenCalledWith('verify-device', {
      body: { action: 'reauth', captchaToken: 't2' },
    });
  });

  it('stops at a wrong password, and skips ending an unknown session', async () => {
    a.getClaims!.mockResolvedValueOnce({ data: null });
    a.signInWithPassword!.mockResolvedValueOnce({ error: fail });
    await expect(auth.startReauthentication('e', 'p')).rejects.toBe(fail);
    expect(invoke).not.toHaveBeenCalled();

    a.getClaims!.mockResolvedValueOnce({ data: { claims: {} } });
    a.signInWithPassword!.mockResolvedValueOnce(ok);
    invoke.mockResolvedValueOnce({ data: { status: 'code_sent' }, error: null });
    await auth.startReauthentication('e', 'p');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('checks the code like a device code', async () => {
    invoke.mockResolvedValueOnce({ data: { status: 'verified' }, error: null });
    await auth.finishReauthentication('user-1', '123456');
    expect(invoke).toHaveBeenCalledWith('verify-device', {
      body: { action: 'verify', code: '123456', label },
    });
  });

  it('uses the authenticator instead of an email code when the account has one', async () => {
    (verifiedAuthenticator as jest.Mock).mockResolvedValueOnce('factor-1');
    a.getClaims!.mockResolvedValueOnce({ data: { claims: {} } });
    a.signInWithPassword!.mockResolvedValueOnce(ok);
    await expect(auth.startReauthentication('e', 'p')).resolves.toBe('authenticator');
    expect(invoke).not.toHaveBeenCalled();

    await auth.finishReauthentication('user-1', '654321', 'authenticator');
    expect(verifyWithAuthenticator).toHaveBeenCalledWith('654321');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('asks Auth for the new address', async () => {
    a.updateUser!.mockResolvedValueOnce(ok);
    await auth.requestEmailChange(' new@example.test ');
    expect(a.updateUser).toHaveBeenCalledWith({ email: 'new@example.test' });
    a.updateUser!.mockResolvedValueOnce({ error: fail });
    await expect(auth.requestEmailChange('x@example.test')).rejects.toBe(fail);
  });
});

describe('signing out', () => {
  it('signs out this device only', async () => {
    await auth.signOut();
    expect(a.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('signs out everywhere: trusted devices removed, then every session revoked', async () => {
    await secureStorage.setItem('dartclub.deviceTrust.user-1', 't');
    deleteEq.mockResolvedValueOnce(ok);
    a.signOut!.mockResolvedValueOnce(ok);
    await auth.signOutEverywhere('user-1');
    expect(supabase.from).toHaveBeenCalledWith('trusted_devices');
    expect(deleteEq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(a.signOut).toHaveBeenCalledWith({ scope: 'global' });
    await expect(secureStorage.getItem('dartclub.deviceTrust.user-1')).resolves.toBeNull();
  });

  it('stops if the devices cannot be removed, and reports a failed sign-out', async () => {
    deleteEq.mockResolvedValueOnce({ error: fail });
    await expect(auth.signOutEverywhere('u')).rejects.toBe(fail);
    expect(a.signOut).not.toHaveBeenCalled();

    deleteEq.mockResolvedValueOnce(ok);
    a.signOut!.mockResolvedValueOnce({ error: fail });
    await expect(auth.signOutEverywhere('u')).rejects.toBe(fail);
  });
});
