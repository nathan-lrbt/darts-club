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
import { CHALLENGE_COOKIE } from './rules';

const state = vi.hoisted(() => ({
  supabase: null as unknown,
  cookies: null as unknown,
  requireStaff: null as unknown as () => Promise<unknown>,
}));
vi.mock('next/headers', () => ({ cookies: async () => state.cookies }));
vi.mock('next/navigation', () => ({ redirect: (p: string) => redirectMock(p) }));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.supabase,
}));
vi.mock('./access', () => ({ requireStaff: () => state.requireStaff() }));
vi.mock('next/cache', () => ({ refresh: vi.fn() }));

const { reauthenticate, beginBackupEnrollment, verifyBackupCode, removeFactor, setPin } =
  await import('./security-actions');
const { isRecentlyAuthenticated } = await import('./code-check');

const F = '11111111-1111-1111-1111-111111111111';
const G = '33333333-3333-3333-3333-333333333333';
const C = '22222222-2222-2222-2222-222222222222';
let sb: FakeSupabase;
let jar: ReturnType<typeof fakeCookies>;
let fresh: boolean;

beforeEach(() => {
  sb = fakeSupabase();
  jar = fakeCookies();
  state.supabase = sb;
  state.cookies = jar;
  fresh = true;
  state.requireStaff = vi.fn(async () => ({
    status: 'ready',
    userId: 'u1',
    email: 's@x.test',
    role: 'staff',
  }));
  sb.rpc.mockImplementation(async (name: string) => {
    if (name === 'mfa_lock_status') return { data: { locked_until: null }, error: null };
    if (name === 'my_reauth_status')
      return { data: { fresh_until: fresh ? '2026-12-03T10:00:00Z' : null }, error: null };
    return { data: null, error: null };
  });
  sb.auth.mfa.listFactors.mockResolvedValue({
    data: { all: [{ id: F, factor_type: 'totp' }], totp: [{ id: F }] },
    error: null,
  });
  sb.auth.mfa.challenge.mockResolvedValue({
    data: { id: C, expires_at: Date.now() / 1000 + 300 },
    error: null,
  });
});

const redirectOf = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(Redirect);
  return (err as Redirect).path;
};

describe('isRecentlyAuthenticated', () => {
  it('follows the database answer, and treats errors as stale', async () => {
    expect(await isRecentlyAuthenticated(sb as never)).toBe(true);
    fresh = false;
    expect(await isRecentlyAuthenticated(sb as never)).toBe(false);
    sb.rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await isRecentlyAuthenticated(sb as never)).toBe(false);
  });
});

describe('reauthenticate', () => {
  const submit = (fields: Record<string, string>) =>
    reauthenticate(undefined, form({ factorId: F, code: '123456', next: '/security', ...fields }));

  it('needs a password and a well-formed code before touching the session', async () => {
    expect(await submit({ password: '' })).toEqual({ error: bo.reauth.invalidPassword });
    expect(await submit({ password: 'pw', code: '12' })).toEqual({ error: bo.mfa.codeFormat });
    expect(sb.auth.signInWithPassword).not.toHaveBeenCalled();
  });
  it('reports a wrong password, and Auth rate limits', async () => {
    sb.auth.signInWithPassword.mockResolvedValueOnce({ data: {}, error: { status: 400 } });
    expect(await submit({ password: 'bad' })).toEqual({ error: bo.reauth.invalidPassword });
    sb.auth.signInWithPassword.mockResolvedValueOnce({ data: {}, error: { status: 429 } });
    expect(await submit({ password: 'bad' })).toEqual({ error: bo.signIn.rateLimited });
  });
  it('signs in again as the same user, ends the old session, checks the code, goes back', async () => {
    sb.auth.getClaims.mockResolvedValueOnce({
      data: { claims: { session_id: 'old-session' } },
      error: null,
    });
    jar.jar.set(CHALLENGE_COOKIE, 'stale');
    expect(await redirectOf(submit({ password: 'pw' }))).toBe('/security');
    expect(sb.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 's@x.test',
      password: 'pw',
      options: { captchaToken: undefined },
    });
    expect(sb.rpc).toHaveBeenCalledWith('end_my_other_session', { p_session: 'old-session' });
    expect(sb.auth.mfa.challenge).toHaveBeenCalledTimes(1);
  });
  it('passes the CAPTCHA token, and says when Auth refuses it', async () => {
    sb.auth.signInWithPassword.mockResolvedValueOnce({
      data: {},
      error: { status: 400, code: 'captcha_failed' },
    });
    expect(await submit({ password: 'pw', captchaToken: 'tok' })).toEqual({
      error: bo.signIn.captcha,
    });
    expect(sb.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 's@x.test',
      password: 'pw',
      options: { captchaToken: 'tok' },
    });
    expect(sb.auth.mfa.challenge).not.toHaveBeenCalled();
  });
  it('never redirects outside the back-office, and copes without a previous session', async () => {
    expect(await redirectOf(submit({ password: 'pw', next: 'https://evil.test' }))).toBe('/');
    expect(sb.rpc).not.toHaveBeenCalledWith('end_my_other_session', expect.anything());
  });
  it('reports a wrong code', async () => {
    sb.auth.mfa.verify.mockResolvedValueOnce({
      data: {},
      error: { code: 'mfa_verification_failed' },
    });
    expect(await submit({ password: 'pw' })).toEqual({ error: bo.mfa.invalidCode });
  });
});

describe('backup authenticator', () => {
  it('needs a recent re-authentication', async () => {
    fresh = false;
    expect(await beginBackupEnrollment()).toEqual({ error: bo.security.needReauth });
    expect(await verifyBackupCode(undefined, form({ factorId: F, code: '123456' }))).toEqual({
      error: bo.security.needReauth,
    });
    expect(await redirectOf(removeFactor(form({ factorId: F })))).toBe('/reauth?next=/security');
    expect(sb.auth.mfa.enroll).not.toHaveBeenCalled();
  });
  it('enrolls after removing unfinished factors', async () => {
    sb.auth.mfa.listFactors.mockResolvedValueOnce({
      data: {
        all: [
          { id: 'draft', factor_type: 'totp', status: 'unverified' },
          { id: F, factor_type: 'totp', status: 'verified' },
        ],
        totp: [],
      },
      error: null,
    });
    sb.auth.mfa.enroll.mockResolvedValueOnce({
      data: { id: G, totp: { qr_code: 'data:q', secret: 'S' } },
      error: null,
    });
    expect(await beginBackupEnrollment()).toEqual({ factorId: G, qrCode: 'data:q', secret: 'S' });
    expect(sb.auth.mfa.unenroll).toHaveBeenCalledWith({ factorId: 'draft' });
    expect(sb.auth.mfa.enroll.mock.calls[0]![0]).toMatchObject({
      friendlyName: expect.stringMatching(/^Secours /),
    });
  });
  it('reports an enrollment failure', async () => {
    sb.auth.mfa.listFactors.mockResolvedValueOnce({ data: null, error: null });
    sb.auth.mfa.enroll.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await beginBackupEnrollment()).toEqual({ error: bo.mfa.error });
  });
  it('confirms the new app with its first code', async () => {
    expect(
      await redirectOf(verifyBackupCode(undefined, form({ factorId: F, code: '123456' }))),
    ).toBe('/security?done=added');
    expect(await verifyBackupCode(undefined, form({ factorId: F, code: 'x' }))).toEqual({
      error: bo.mfa.codeFormat,
    });
  });
});

describe('removeFactor', () => {
  it('keeps the last app', async () => {
    expect(await redirectOf(removeFactor(form({ factorId: F })))).toBe('/security?done=last');
    sb.auth.mfa.listFactors.mockResolvedValueOnce({ data: null, error: null });
    expect(await redirectOf(removeFactor(form({ factorId: F })))).toBe('/security?done=last');
    expect(sb.auth.mfa.unenroll).not.toHaveBeenCalled();
  });
  it('refuses a factor that is not the user’s, removes one of two', async () => {
    sb.auth.mfa.listFactors.mockResolvedValue({
      data: { all: [], totp: [{ id: F }, { id: G }] },
      error: null,
    });
    expect(await redirectOf(removeFactor(form({ factorId: C })))).toBe('/security?done=last');
    expect(await redirectOf(removeFactor(form({ factorId: G })))).toBe('/security?done=removed');
    expect(sb.auth.mfa.unenroll).toHaveBeenCalledWith({ factorId: G });
  });
});

describe('setPin', () => {
  const s = bo.security;
  const pinForm = (pin: string, confirm = pin) => form({ pin, confirm });
  let answer: { data: unknown; error: unknown };
  beforeEach(() => {
    answer = { data: { ok: true }, error: null };
    const base = sb.rpc.getMockImplementation()!;
    sb.rpc.mockImplementation(async (name: string) =>
      name === 'set_my_pin' ? (answer as never) : base(name),
    );
  });

  it('saves a PIN typed twice', async () => {
    expect(await setPin(undefined, pinForm('482915'))).toEqual({ ok: s.pinSaved });
    expect(sb.rpc).toHaveBeenCalledWith('set_my_pin', { p_pin: '482915' });
  });
  it('needs a recent re-authentication', async () => {
    fresh = false;
    expect(await setPin(undefined, pinForm('482915'))).toEqual({ error: s.pinNeedReauth });
    expect(sb.rpc).not.toHaveBeenCalledWith('set_my_pin', expect.anything());
  });
  it('checks the format and the confirmation first', async () => {
    expect(await setPin(undefined, pinForm('48291'))).toEqual({ error: s.pinErrors.format });
    expect(await setPin(undefined, pinForm('482915', '482916'))).toEqual({
      error: s.pinErrors.mismatch,
    });
    expect(sb.rpc).not.toHaveBeenCalledWith('set_my_pin', expect.anything());
  });
  it('explains refusals from the database', async () => {
    answer = { data: { ok: false, error: 'trivial_pin' }, error: null };
    expect(await setPin(undefined, pinForm('123456'))).toEqual({ error: s.pinErrors.trivial_pin });
    answer = { data: { ok: false, error: 'invalid_pin' }, error: null };
    expect(await setPin(undefined, pinForm('482915'))).toEqual({ error: s.pinErrors.format });
    answer = { data: null, error: { message: 'reauth_required' } };
    expect(await setPin(undefined, pinForm('482915'))).toEqual({ error: s.pinNeedReauth });
    answer = { data: null, error: { message: 'boom' } };
    expect(await setPin(undefined, pinForm('482915'))).toEqual({ error: s.pinErrors.generic });
  });
});
