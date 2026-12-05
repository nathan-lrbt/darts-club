import { AuthFlowError, authErrorMessage, isRevokedSession } from '@/lib/authErrors';

describe('authErrorMessage', () => {
  it.each([
    [
      { code: 'invalid_credentials', message: 'Invalid login credentials' },
      'auth.errors.invalidCredentials',
    ],
    [{ code: 'email_not_confirmed' }, 'auth.errors.emailNotConfirmed'],
    [{ code: 'weak_password' }, 'auth.errors.weakPassword'],
    [{ code: 'over_email_send_rate_limit' }, 'auth.errors.rateLimited'],
    [{ code: 'otp_expired' }, 'auth.errors.codeExpired'],
    [new AuthFlowError('too_many_attempts'), 'auth.errors.tooManyAttempts'],
    [new AuthFlowError('captcha_failed'), 'auth.errors.captcha'],
    [new AuthFlowError('no_code'), 'auth.errors.codeExpired'],
    [{ message: 'Error running hook URI: terms_not_accepted' }, 'auth.errors.consentRequired'],
    [{ message: 'birthdate_required' }, 'auth.errors.invalidBirthdate'],
    [{ message: 'account_suspended' }, 'auth.errors.suspended'],
    [{ code: 'something_new' }, 'auth.errors.generic'],
    [new Error('Network request failed'), 'auth.errors.generic'],
    [null, 'auth.errors.generic'],
  ])('maps %j to %s', (error, key) => expect(authErrorMessage(error).key).toBe(key));

  it('reads the minimum age from the sign-up hook', () => {
    expect(authErrorMessage({ message: 'underage:16' })).toEqual({
      key: 'auth.errors.underage',
      params: { age: 16 },
    });
  });

  it('reports the attempts left for a wrong device code', () => {
    expect(authErrorMessage(new AuthFlowError('invalid', { attemptsLeft: 2 }))).toEqual({
      key: 'auth.errors.invalidCodeLeft',
      params: { count: 2 },
    });
    expect(authErrorMessage(new AuthFlowError('invalid'))).toEqual({
      key: 'auth.errors.invalidCode',
    });
  });

  it('says until when the authenticator is locked, in Zurich time and the app language', () => {
    const locked = new AuthFlowError('locked', { lockedUntil: '2026-12-05T17:30:00Z' });
    expect(authErrorMessage(locked)).toEqual({
      key: 'authenticator.locked',
      params: { time: '18:30' },
    });
    expect(authErrorMessage(new AuthFlowError('locked'))).toEqual({ key: 'auth.errors.generic' });
    expect(authErrorMessage(new AuthFlowError('expired'))).toEqual({
      key: 'auth.errors.codeExpired',
    });
  });

  it('is a named Error with its code', () => {
    const error = new AuthFlowError('rate_limited');
    expect([error.name, error.message, error.details]).toEqual([
      'AuthFlowError',
      'rate_limited',
      {},
    ]);
  });
});

describe('isRevokedSession', () => {
  it('recognises a session the server refuses', () => {
    expect(isRevokedSession(new AuthFlowError('not_authorized'))).toBe(true);
    for (const code of ['PGRST301', 'PGRST302', 'PGRST303']) {
      expect(isRevokedSession({ code, message: 'JWT' })).toBe(true);
    }
  });
  it('treats anything else as a passing problem', () => {
    for (const error of [
      new AuthFlowError('server_error'),
      new TypeError('Network request failed'),
      { code: '42501' },
      { code: 7 },
      null,
      undefined,
    ]) {
      expect(isRevokedSession(error)).toBe(false);
    }
  });
});
