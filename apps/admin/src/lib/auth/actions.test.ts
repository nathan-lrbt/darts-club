import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo } from '@/lib/text';
import {
  fakeCookies,
  fakeSupabase,
  form,
  Redirect,
  redirectMock,
  type FakeSupabase,
} from '@/test/fakes';
import { CHALLENGE_COOKIE, encodeChallenge, IDLE_COOKIE } from './rules';

const state = vi.hoisted(() => ({
  supabase: null as unknown,
  cookies: null as unknown,
  requireStep: null as unknown as (...a: unknown[]) => Promise<unknown>,
}));
vi.mock('next/headers', () => ({ cookies: async () => state.cookies }));
vi.mock('next/navigation', () => ({ redirect: (p: string) => redirectMock(p) }));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.supabase,
}));
vi.mock('./access', () => ({ requireStep: (...a: unknown[]) => state.requireStep(...a) }));

const { signIn, signOut, beginEnrollment, verifyCode } = await import('./actions');

const F = '11111111-1111-1111-1111-111111111111';
const C = '22222222-2222-2222-2222-222222222222';
let sb: FakeSupabase;
let jar: ReturnType<typeof fakeCookies>;

beforeEach(() => {
  sb = fakeSupabase();
  jar = fakeCookies();
  state.supabase = sb;
  state.cookies = jar;
  state.requireStep = vi.fn(async () => ({ status: 'challenge', userId: 'u1' }));
});

const redirectOf = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(Redirect);
  return (err as Redirect).path;
};

describe('signIn', () => {
  it('refuses empty fields without calling Auth', async () => {
    expect(await signIn(undefined, form({ email: '', password: '' }))).toEqual({
      error: bo.signIn.invalid,
    });
    expect(sb.auth.signInWithPassword).not.toHaveBeenCalled();
  });
  it.each([
    [400, bo.signIn.invalid],
    [429, bo.signIn.rateLimited],
    [500, bo.signIn.error],
  ])('maps Auth status %i to a message', async (status, message) => {
    sb.auth.signInWithPassword.mockResolvedValueOnce({ data: {}, error: { status } });
    expect(await signIn(undefined, form({ email: 'a@b.test', password: 'pw' }))).toEqual({
      error: message,
    });
  });
  it('starts the idle window and goes home on success', async () => {
    expect(await redirectOf(signIn(undefined, form({ email: ' a@b.test ', password: 'pw' })))).toBe(
      '/',
    );
    expect(sb.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'a@b.test',
      password: 'pw',
      options: { captchaToken: undefined },
    });
    expect(jar.jar.has(IDLE_COOKIE)).toBe(true);
  });
  it('passes the CAPTCHA token, and says when Auth refuses it', async () => {
    sb.auth.signInWithPassword.mockResolvedValueOnce({
      data: {},
      error: { status: 400, code: 'captcha_failed' },
    });
    expect(
      await signIn(undefined, form({ email: 'a@b.test', password: 'pw', captchaToken: 'tok' })),
    ).toEqual({ error: bo.signIn.captcha });
    expect(sb.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'a@b.test',
      password: 'pw',
      options: { captchaToken: 'tok' },
    });
  });
});

describe('signOut', () => {
  it('signs out, clears the back-office cookies and goes to the sign-in page', async () => {
    jar.jar.set(IDLE_COOKIE, '1');
    jar.jar.set(CHALLENGE_COOKIE, 'x');
    expect(await redirectOf(signOut())).toBe('/login');
    expect(sb.auth.signOut).toHaveBeenCalled();
    expect(jar.jar.size).toBe(0);
  });
});

describe('beginEnrollment', () => {
  it('is only for sessions that must enroll', async () => {
    state.requireStep = vi.fn(async () => redirectMock('/'));
    expect(await redirectOf(beginEnrollment())).toBe('/');
    expect(state.requireStep).toHaveBeenCalledWith(['enroll']);
  });
  it('removes unfinished factors, then returns the QR code and secret', async () => {
    sb.auth.mfa.listFactors.mockResolvedValueOnce({
      data: {
        all: [
          { id: 'old', factor_type: 'totp', status: 'unverified' },
          { id: 'ok', factor_type: 'totp', status: 'verified' },
        ],
        totp: [],
      },
      error: null,
    });
    sb.auth.mfa.enroll.mockResolvedValueOnce({
      data: { id: F, totp: { qr_code: 'data:image/svg+xml;x', secret: 'ABC' } },
      error: null,
    });
    expect(await beginEnrollment()).toEqual({
      factorId: F,
      qrCode: 'data:image/svg+xml;x',
      secret: 'ABC',
    });
    expect(sb.auth.mfa.unenroll).toHaveBeenCalledTimes(1);
    expect(sb.auth.mfa.unenroll).toHaveBeenCalledWith({ factorId: 'old' });
  });
  it('reports an Auth failure', async () => {
    sb.auth.mfa.listFactors.mockResolvedValueOnce({ data: null, error: null });
    sb.auth.mfa.enroll.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await beginEnrollment()).toEqual({ error: bo.mfa.error });
  });
});

describe('verifyCode', () => {
  const factors = { data: { all: [{ id: F, factor_type: 'totp' }], totp: [] }, error: null };
  const submit = (code = '123456', factorId = F) => verifyCode(undefined, form({ factorId, code }));

  beforeEach(() => {
    sb.rpc.mockImplementation(async (name: string) =>
      name === 'mfa_lock_status'
        ? { data: { locked_until: null }, error: null }
        : { data: null, error: null },
    );
    sb.auth.mfa.listFactors.mockResolvedValue(factors);
    sb.auth.mfa.challenge.mockResolvedValue({
      data: { id: C, expires_at: Date.now() / 1000 + 300 },
      error: null,
    });
  });

  it('checks the code format first', async () => {
    expect(await submit('12ab')).toEqual({ error: bo.mfa.codeFormat });
    expect(sb.rpc).not.toHaveBeenCalled();
  });
  it('refuses while locked, showing the time in Zurich', async () => {
    sb.rpc.mockResolvedValueOnce({ data: { locked_until: '2026-12-03T10:15:00Z' }, error: null });
    expect(await submit()).toEqual({ error: bo.mfa.locked.replace('{{time}}', '11:15') });
    expect(sb.auth.mfa.verify).not.toHaveBeenCalled();
  });
  it('reports a failing lock check', async () => {
    sb.rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await submit()).toEqual({ error: bo.mfa.error });
  });
  it('refuses a factor that is not the user’s', async () => {
    expect(await submit('123456', C)).toEqual({ error: bo.mfa.error });
  });
  it('reports a failed challenge', async () => {
    sb.auth.mfa.challenge.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await submit()).toEqual({ error: bo.mfa.error });
  });
  it('creates one challenge and reuses it for the next attempt', async () => {
    sb.auth.mfa.verify.mockResolvedValue({ data: {}, error: { code: 'mfa_verification_failed' } });
    expect(await submit()).toEqual({ error: bo.mfa.invalidCode });
    expect(await submit()).toEqual({ error: bo.mfa.invalidCode });
    expect(sb.auth.mfa.challenge).toHaveBeenCalledTimes(1);
    expect(sb.auth.mfa.verify).toHaveBeenLastCalledWith({
      factorId: F,
      challengeId: C,
      code: '123456',
    });
    expect(sb.rpc).toHaveBeenCalledWith('mfa_record_failure');
  });
  it('reports the lock reached by a wrong code', async () => {
    sb.auth.mfa.verify.mockResolvedValueOnce({
      data: {},
      error: { code: 'mfa_verification_failed' },
    });
    sb.rpc.mockImplementation(async (name: string) =>
      name === 'mfa_record_failure'
        ? { data: { locked_until: '2026-07-01T08:00:00Z' }, error: null }
        : { data: { locked_until: null }, error: null },
    );
    expect(await submit()).toEqual({ error: bo.mfa.locked.replace('{{time}}', '10:00') });
  });
  it('drops an expired challenge', async () => {
    jar.jar.set(
      CHALLENGE_COOKIE,
      encodeChallenge({ factorId: F, challengeId: C, expiresAt: Date.now() / 1000 + 300 }),
    );
    sb.auth.mfa.verify.mockResolvedValueOnce({
      data: {},
      error: { code: 'mfa_challenge_expired' },
    });
    expect(await submit()).toEqual({ error: bo.mfa.expired });
    expect(sb.auth.mfa.challenge).not.toHaveBeenCalled();
    expect(jar.jar.has(CHALLENGE_COOKIE)).toBe(false);
  });
  it('reports other Auth errors', async () => {
    sb.auth.mfa.verify.mockResolvedValueOnce({ data: {}, error: { code: 'unexpected_failure' } });
    expect(await submit()).toEqual({ error: bo.mfa.error });
  });
  it('on success: clears the challenge and failures, starts the idle window, goes home', async () => {
    expect(await redirectOf(submit())).toBe('/');
    expect(sb.rpc).toHaveBeenCalledWith('mfa_record_success');
    expect(jar.jar.has(CHALLENGE_COOKIE)).toBe(false);
    expect(jar.jar.has(IDLE_COOKIE)).toBe(true);
    expect(state.requireStep).toHaveBeenCalledWith(['enroll', 'challenge']);
  });
  it('handles a form without fields', async () => {
    expect(await verifyCode(undefined, new FormData())).toEqual({ error: bo.mfa.codeFormat });
  });
});
