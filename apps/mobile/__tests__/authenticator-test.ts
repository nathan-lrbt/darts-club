import * as authenticator from '@/lib/authenticator';
import { AuthFlowError } from '@/lib/authErrors';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      mfa: {
        listFactors: jest.fn(),
        getAuthenticatorAssuranceLevel: jest.fn(),
        challenge: jest.fn(),
        verify: jest.fn(),
        enroll: jest.fn(),
        unenroll: jest.fn(),
      },
      refreshSession: jest.fn(),
    },
    rpc: jest.fn(),
  },
}));

const mfa = supabase.auth.mfa as unknown as Record<string, jest.Mock>;
const refreshSession = supabase.auth.refreshSession as jest.Mock;
const rpc = supabase.rpc as jest.Mock;
const fail = new Error('network');
const factors = (...all: { id: string; status: string; factor_type?: string }[]) => ({
  data: { all: all.map((f) => ({ factor_type: 'totp', ...f })) },
  error: null,
});
const now = () => Math.floor(Date.now() / 1000);
const notLocked = { data: { locked_until: null }, error: null };
const challenged = (id = 'ch-1', ttl = 300) => ({
  data: { id, expires_at: now() + ttl },
  error: null,
});
const authError = (code: string) => ({ error: Object.assign(new Error(code), { code }) });

beforeEach(() => {
  jest.clearAllMocks();
  authenticator.resetAuthenticatorChallenge();
});

describe('factors and assurance level', () => {
  it('finds the verified authenticator only', async () => {
    mfa.listFactors!.mockResolvedValueOnce(
      factors(
        { id: 'draft', status: 'unverified' },
        { id: 'phone', status: 'verified', factor_type: 'phone' },
        { id: 'app', status: 'verified' },
      ),
    );
    await expect(authenticator.verifiedAuthenticator()).resolves.toBe('app');
    mfa.listFactors!.mockResolvedValueOnce(factors({ id: 'draft', status: 'unverified' }));
    await expect(authenticator.verifiedAuthenticator()).resolves.toBeNull();
    mfa.listFactors!.mockResolvedValueOnce({ data: null, error: fail });
    await expect(authenticator.verifiedAuthenticator()).rejects.toBe(fail);
  });

  it('needs the authenticator only while the session is aal1 and the account has one', async () => {
    const level = (currentLevel: string, nextLevel: string) =>
      mfa.getAuthenticatorAssuranceLevel!.mockResolvedValueOnce({
        data: { currentLevel, nextLevel },
        error: null,
      });
    level('aal1', 'aal2');
    await expect(authenticator.needsAuthenticator()).resolves.toBe(true);
    level('aal1', 'aal1');
    await expect(authenticator.needsAuthenticator()).resolves.toBe(false);
    level('aal2', 'aal2');
    await expect(authenticator.needsAuthenticator()).resolves.toBe(false);
    mfa.getAuthenticatorAssuranceLevel!.mockResolvedValueOnce({ data: null, error: fail });
    await expect(authenticator.needsAuthenticator()).rejects.toBe(fail);
  });
});

describe('checking a code', () => {
  it('refuses a malformed code without calling the server', async () => {
    await expect(authenticator.checkAuthenticatorCode('f', '12a456')).rejects.toEqual(
      new AuthFlowError('invalid'),
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it('stops while the account is locked', async () => {
    rpc.mockResolvedValueOnce({ data: { locked_until: '2026-12-05T18:30:00Z' }, error: null });
    const error = await authenticator.checkAuthenticatorCode('f', '123456').catch((e) => e);
    expect(error).toBeInstanceOf(AuthFlowError);
    expect(error.code).toBe('locked');
    expect(error.details.lockedUntil).toBe('2026-12-05T18:30:00Z');
    expect(mfa.challenge).not.toHaveBeenCalled();

    rpc.mockResolvedValueOnce({ data: null, error: fail });
    await expect(authenticator.checkAuthenticatorCode('f', '123456')).rejects.toBe(fail);
  });

  it('reuses one challenge across wrong codes, and records each failure', async () => {
    rpc.mockResolvedValue(notLocked);
    mfa.challenge!.mockResolvedValueOnce(challenged('ch-1'));
    mfa.verify!.mockResolvedValue(authError('mfa_verification_failed'));
    await expect(authenticator.checkAuthenticatorCode('f', ' 111111 ')).rejects.toEqual(
      new AuthFlowError('invalid'),
    );
    await expect(authenticator.checkAuthenticatorCode('f', '222222')).rejects.toEqual(
      new AuthFlowError('invalid'),
    );
    expect(mfa.challenge).toHaveBeenCalledTimes(1);
    expect(mfa.verify).toHaveBeenLastCalledWith({
      factorId: 'f',
      challengeId: 'ch-1',
      code: '222222',
    });
    expect(rpc).toHaveBeenCalledWith('mfa_record_failure');
  });

  it('reports the lock that a wrong code starts', async () => {
    rpc
      .mockResolvedValueOnce(notLocked)
      .mockResolvedValueOnce({ data: { locked_until: '2026-12-05T18:30:00Z' }, error: null });
    mfa.challenge!.mockResolvedValueOnce(challenged());
    mfa.verify!.mockResolvedValueOnce(authError('mfa_verification_failed'));
    const error = await authenticator.checkAuthenticatorCode('f', '123456').catch((e) => e);
    expect(error.code).toBe('locked');
  });

  it('starts a new challenge when the old one expired, for another factor, or close to expiry', async () => {
    rpc.mockResolvedValue(notLocked);
    mfa
      .challenge!.mockResolvedValueOnce(challenged('ch-1'))
      .mockResolvedValueOnce(challenged('ch-2'))
      .mockResolvedValueOnce(challenged('ch-3', 10))
      .mockResolvedValueOnce(challenged('ch-4'));
    mfa
      .verify!.mockResolvedValueOnce(authError('mfa_challenge_expired'))
      .mockResolvedValue(authError('mfa_verification_failed'));
    await expect(authenticator.checkAuthenticatorCode('f', '123456')).rejects.toEqual(
      new AuthFlowError('expired'),
    );
    await authenticator.checkAuthenticatorCode('f', '123456').catch(() => undefined);
    expect(mfa.verify).toHaveBeenLastCalledWith(expect.objectContaining({ challengeId: 'ch-2' }));
    await authenticator.checkAuthenticatorCode('other', '123456').catch(() => undefined);
    expect(mfa.verify).toHaveBeenLastCalledWith(expect.objectContaining({ challengeId: 'ch-3' }));
    // ch-3 expires in 10 s: too close to reuse.
    await authenticator.checkAuthenticatorCode('other', '123456').catch(() => undefined);
    expect(mfa.verify).toHaveBeenLastCalledWith(expect.objectContaining({ challengeId: 'ch-4' }));
  });

  it('passes on other errors from the challenge or the check', async () => {
    rpc.mockResolvedValue(notLocked);
    mfa.challenge!.mockResolvedValueOnce({ data: null, error: fail });
    await expect(authenticator.checkAuthenticatorCode('f', '123456')).rejects.toBe(fail);
    mfa.challenge!.mockResolvedValueOnce(challenged());
    const other = authError('unexpected');
    mfa.verify!.mockResolvedValueOnce(other);
    await expect(authenticator.checkAuthenticatorCode('f', '123456')).rejects.toBe(other.error);
  });

  it('records the success and starts afresh next time', async () => {
    rpc.mockResolvedValue(notLocked);
    mfa
      .challenge!.mockResolvedValueOnce(challenged('ch-1'))
      .mockResolvedValueOnce(challenged('ch-2'));
    mfa.verify!.mockResolvedValue({ error: null });
    await authenticator.checkAuthenticatorCode('f', '123456');
    expect(rpc).toHaveBeenLastCalledWith('mfa_record_success');
    await authenticator.checkAuthenticatorCode('f', '123456');
    expect(mfa.challenge).toHaveBeenCalledTimes(2);
  });

  it('signs in with the account authenticator, if there is one', async () => {
    mfa.listFactors!.mockResolvedValueOnce(factors());
    await expect(authenticator.verifyWithAuthenticator('123456')).rejects.toEqual(
      new AuthFlowError('no_authenticator'),
    );
    mfa.listFactors!.mockResolvedValueOnce(factors({ id: 'app', status: 'verified' }));
    rpc.mockResolvedValue(notLocked);
    mfa.challenge!.mockResolvedValueOnce(challenged());
    mfa.verify!.mockResolvedValueOnce({ error: null });
    await authenticator.verifyWithAuthenticator('123456');
    expect(mfa.challenge).toHaveBeenCalledWith({ factorId: 'app' });
  });
});

describe('adding and removing', () => {
  it('removes an unfinished attempt, then enrolls a new authenticator', async () => {
    mfa.listFactors!.mockResolvedValueOnce(
      factors(
        { id: 'old-draft', status: 'unverified' },
        { id: 'phone', status: 'unverified', factor_type: 'phone' },
      ),
    );
    mfa.unenroll!.mockResolvedValueOnce({ error: null });
    mfa.enroll!.mockResolvedValueOnce({
      data: { id: 'new', totp: { secret: 'ABCDEFGH', uri: 'otpauth://totp/x', qr_code: '' } },
      error: null,
    });
    await expect(authenticator.startAuthenticatorEnrollment()).resolves.toEqual({
      factorId: 'new',
      secret: 'ABCDEFGH',
      uri: 'otpauth://totp/x',
    });
    expect(mfa.unenroll).toHaveBeenCalledTimes(1);
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'old-draft' });
    expect(mfa.enroll).toHaveBeenCalledWith({
      factorType: 'totp',
      issuer: authenticator.AUTHENTICATOR_ISSUER,
      friendlyName: 'App',
    });
  });

  it('stops on any enrollment error', async () => {
    mfa.listFactors!.mockResolvedValueOnce({ data: null, error: fail });
    await expect(authenticator.startAuthenticatorEnrollment()).rejects.toBe(fail);
    mfa.listFactors!.mockResolvedValueOnce(factors({ id: 'd', status: 'unverified' }));
    mfa.unenroll!.mockResolvedValueOnce({ error: fail });
    await expect(authenticator.startAuthenticatorEnrollment()).rejects.toBe(fail);
    mfa.listFactors!.mockResolvedValueOnce(factors());
    mfa.enroll!.mockResolvedValueOnce({ data: null, error: fail });
    await expect(authenticator.startAuthenticatorEnrollment()).rejects.toBe(fail);
  });

  it('confirms the enrollment with the first code', async () => {
    rpc.mockResolvedValue(notLocked);
    mfa.challenge!.mockResolvedValueOnce(challenged());
    mfa.verify!.mockResolvedValueOnce({ error: null });
    await authenticator.confirmAuthenticatorEnrollment('new', '123456');
    expect(mfa.challenge).toHaveBeenCalledWith({ factorId: 'new' });
  });

  it('removes the authenticator and refreshes the session', async () => {
    mfa.unenroll!.mockResolvedValueOnce({ error: null });
    refreshSession.mockResolvedValueOnce({ error: null });
    await authenticator.removeAuthenticator('app');
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'app' });
    expect(refreshSession).toHaveBeenCalled();

    mfa.unenroll!.mockResolvedValueOnce({ error: fail });
    await expect(authenticator.removeAuthenticator('app')).rejects.toBe(fail);
    mfa.unenroll!.mockResolvedValueOnce({ error: null });
    refreshSession.mockResolvedValueOnce({ error: fail });
    await expect(authenticator.removeAuthenticator('app')).rejects.toBe(fail);
  });
});
