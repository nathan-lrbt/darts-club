import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resources } from '@dartclub/shared/i18n';
import { bo } from '@/lib/text';
import { fakeSupabase, Redirect, redirectMock } from '@/test/fakes';

const state = vi.hoisted(() => ({
  access: { status: 'signedOut' } as Record<string, unknown>,
  supabase: null as unknown,
}));
vi.mock('next/navigation', () => ({ redirect: (p: string) => redirectMock(p) }));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.supabase,
}));
vi.mock('@/lib/auth/actions', () => ({
  signIn: vi.fn(),
  signOut: vi.fn(),
  beginEnrollment: vi.fn(),
  verifyCode: vi.fn(),
}));
vi.mock('@/lib/auth/security-actions', () => ({
  reauthenticate: vi.fn(),
  beginBackupEnrollment: vi.fn(),
  removeFactor: vi.fn(),
  verifyBackupCode: vi.fn(),
}));
vi.mock('@/lib/auth/access', async () => {
  const { pathFor } = await import('@/lib/auth/rules');
  const get = async () => state.access;
  const step = async (s: string[]) =>
    s.includes(String(state.access.status))
      ? state.access
      : redirectMock(pathFor(state.access as never));
  const actual = await vi.importActual<typeof import('@/lib/auth/access')>('@/lib/auth/access');
  return {
    myFactors: actual.myFactors,
    getAccess: get,
    requireStep: step,
    requireStaff: () => step(['ready']),
    requireAdmin: async () => {
      const a = await step(['ready']);
      return a.role === 'admin' ? a : redirectMock('/');
    },
  };
});

const { LoginGate, default: LoginPage } = await import('./login/page');
const { MfaStep, default: MfaPage } = await import('./mfa/page');
const { NoAccess, default: NoAccessPage } = await import('./no-access/page');
const { ReauthStep, default: ReauthPage } = await import('./reauth/page');
const { Panel: SecurityContent } = await import('./security/page');
const { Panel: DevicesContent } = await import('./devices/page');
const { BackOfficePage, Guarded } = await import('@/components/BackOfficePage');
const { default: HomePage } = await import('./page');
const sections = [
  ...(await Promise.all(
    ['scan', 'security', 'settings', 'devices', 'audit'].map(
      async (n) => (await import(`./${n}/page.tsx`)).default,
    ),
  )),
  (await import('./settings/resources/page')).default,
  (await import('./settings/hours/page')).default,
];

const ready = (role: string) => ({ status: 'ready', userId: 'u', email: 'e@x.test', role });
const redirected = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => (e instanceof Redirect ? e.path : e),
  );

beforeEach(() => {
  state.supabase = fakeSupabase();
});

describe('sign-in pages', () => {
  it('page shells frame their step with a title', () => {
    for (const [Page, title] of [
      [() => LoginPage({ searchParams: Promise.resolve({}) } as never), bo.signIn.title],
      [MfaPage, bo.mfa.challengeTitle],
      [NoAccessPage, bo.noAccess.title],
      [() => ReauthPage({ searchParams: Promise.resolve({}) } as never), bo.reauth.title],
    ] as const) {
      expect((Page as () => ReactElement<{ title: string }>)().props.title).toBe(title);
    }
  });
  it('login: shows the form when signed out, the idle notice when asked', async () => {
    state.access = { status: 'signedOut' };
    render(await LoginGate({ searchParams: Promise.resolve({ reason: 'idle' }) }));
    expect(screen.getByText(bo.signIn.idle)).toBeDefined();
  });
  it('login: sends a signed-in user onwards', async () => {
    state.access = { status: 'challenge', userId: 'u' };
    expect(await redirected(LoginGate({ searchParams: Promise.resolve({}) }))).toBe('/mfa');
  });
  it('mfa: enrollment or challenge', async () => {
    state.access = { status: 'enroll', userId: 'u' };
    const { unmount } = render(await MfaStep());
    expect(screen.getByRole('button', { name: bo.mfa.enrollStart })).toBeDefined();
    unmount();
    state.access = { status: 'challenge', userId: 'u' };
    (state.supabase as ReturnType<typeof fakeSupabase>).auth.mfa.listFactors.mockResolvedValueOnce({
      data: {
        all: [],
        totp: [
          { id: 'a', friendly_name: 'Phone' },
          { id: 'b', friendly_name: null },
        ],
      },
      error: null,
    });
    render(await MfaStep());
    expect(screen.getByRole('option', { name: 'Phone' })).toBeDefined();
    expect(screen.getByRole('option', { name: 'b' })).toBeDefined();
  });
  it('mfa: copes with factors failing to load', async () => {
    state.access = { status: 'challenge', userId: 'u' };
    (state.supabase as ReturnType<typeof fakeSupabase>).auth.mfa.listFactors.mockResolvedValueOnce({
      data: null,
      error: null,
    });
    render(await MfaStep());
    expect(screen.getByLabelText(bo.mfa.code)).toBeDefined();
  });
  it('no-access: explains players and suspended accounts', async () => {
    state.access = { status: 'player' };
    const { unmount } = render(await NoAccess());
    expect(screen.getByText(bo.noAccess.player)).toBeDefined();
    unmount();
    state.access = { status: 'suspended' };
    render(await NoAccess());
    expect(screen.getByText(bo.noAccess.suspended)).toBeDefined();
  });
});

describe('email-change landing page', () => {
  it('confirms the link in French and English, without needing a session', async () => {
    const { default: EmailConfirmedPage } = await import('./email-confirmed/page');
    render(EmailConfirmedPage());
    for (const lang of ['fr', 'en'] as const) {
      const text = resources[lang].translation.backoffice.emailConfirmed;
      expect(screen.getByText(text.done)).toBeDefined();
      expect(screen.getByText(text.both)).toBeDefined();
      expect(screen.getByText(text.back)).toBeDefined();
    }
  });
});

describe('re-authentication page', () => {
  it('shows the form with a safe return path', async () => {
    state.access = ready('staff');
    const { container } = render(
      await ReauthStep({ searchParams: Promise.resolve({ next: '//evil.test' }) }),
    );
    expect(screen.getByText(bo.reauth.intro)).toBeDefined();
    expect((container.querySelector('input[name=next]') as HTMLInputElement).value).toBe('/');
  });
  it('is for signed-in staff only', async () => {
    state.access = { status: 'signedOut' };
    expect(await redirected(ReauthStep({ searchParams: Promise.resolve({}) }))).toBe('/login');
  });
});

describe('account security page', () => {
  it('passes the outcome of the last change to the panel', async () => {
    const el = (await SecurityContent({
      searchParams: Promise.resolve({ done: 'removed' }),
    })) as ReactElement<{ done?: string }>;
    expect(el.props.done).toBe('removed');
  });
});

describe('devices page', () => {
  it('passes the outcome of the last change to the tablet and screen lists', async () => {
    const el = (await DevicesContent({
      searchParams: Promise.resolve({ done: 'revoked' }),
    })) as ReactElement<{ children: ReactElement<{ done?: string }>[] }>;
    expect(el.props.children.map((child) => child.props.done)).toEqual(['revoked', 'revoked']);
  });
});

describe('back-office pages', () => {
  it('the back-office opens on the scan screen', () => {
    expect(() => (HomePage as () => unknown)()).toThrow(new Redirect('/scan'));
  });
  it('section pages render', () => {
    for (const Page of sections) {
      const page = (Page as (p: unknown) => ReactElement<{ title: string }>)({
        searchParams: Promise.resolve({}),
      });
      expect(page.props.title).toBeTruthy();
    }
  });
  it('BackOfficePage passes its props to the guard', () => {
    const el = BackOfficePage({ adminOnly: true, title: 'X' }) as ReactElement<{
      children: ReactElement<{ adminOnly: boolean }>;
    }>;
    expect(el.props.children.props.adminOnly).toBe(true);
  });
  it('staff reach staff pages, with a placeholder body by default', async () => {
    state.access = ready('staff');
    render(await Guarded({ adminOnly: false, title: 'Scan' }));
    expect(screen.getByText(bo.home.comingSoon)).toBeDefined();
  });
  it('admin pages send staff home and let admins in', async () => {
    state.access = ready('staff');
    expect(await redirected(Guarded({ adminOnly: true, title: 'S' }))).toBe('/');
    state.access = ready('admin');
    render(await Guarded({ adminOnly: true, title: 'S', children: <p>body</p> }));
    expect(screen.getByText('body')).toBeDefined();
  });
  it('unfinished sessions are sent to their step', async () => {
    state.access = { status: 'enroll', userId: 'u' };
    expect(await redirected(Guarded({ adminOnly: false, title: 'S' }))).toBe('/mfa');
  });
});
