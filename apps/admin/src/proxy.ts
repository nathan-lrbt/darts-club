import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { CHALLENGE_COOKIE, IDLE_COOKIE, IDLE_LIMIT_MS, isIdle } from '@/lib/auth/rules';
import { createNonce, headerSettings, securityHeaders } from '@/lib/security-headers';

/**
 * Pages without a staff session: the bar display (device key), staff tablets (device
 * cookie and PIN, checked by their own server code and the database), the health check and
 * the page players land on after an email-change link (the Auth Site URL).
 */
const PUBLIC_PREFIXES = ['/display', '/device', '/api/health', '/email-confirmed'];
const isPublic = (pathname: string) =>
  PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/**
 * Runs before every page and adds the security headers, with a fresh CSP nonce that
 * Next.js applies to its scripts. On back-office pages it also refreshes the Supabase
 * session cookies, sends signed-out visitors to the sign-in page and ends personal
 * sessions after 12 hours without a request. These are quick checks only: pages and
 * actions check access again on the server (lib/auth/access.ts), and the database on
 * every call.
 */
export async function proxy(request: NextRequest) {
  const headers = securityHeaders(request.nextUrl.pathname, createNonce(), headerSettings(request));
  const secure = <R extends Response>(res: R): R => {
    for (const [name, value] of Object.entries(headers)) res.headers.set(name, value);
    return res;
  };
  // Next.js reads the nonce from the request's CSP header while rendering.
  const next = () => {
    const forwarded = new Headers(request.headers);
    forwarded.set('Content-Security-Policy', headers['Content-Security-Policy']!);
    return NextResponse.next({ request: { headers: forwarded } });
  };

  const done = await sessionChecks(request, next);
  return secure(done);
}

async function sessionChecks(request: NextRequest, next: () => NextResponse) {
  let response = next();
  if (isPublic(request.nextUrl.pathname)) return response;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = next();
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims);
  const onLogin = request.nextUrl.pathname === '/login';

  const redirectTo = (path: string, search = '') => {
    const target = request.nextUrl.clone();
    target.pathname = path;
    target.search = search;
    const redirect = NextResponse.redirect(target);
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  };

  if (!signedIn) return onLogin ? response : redirectTo('/login');

  if (isIdle(request.cookies.get(IDLE_COOKIE)?.value, Date.now())) {
    await supabase.auth.signOut({ scope: 'local' });
    response.cookies.delete(IDLE_COOKIE);
    response.cookies.delete(CHALLENGE_COOKIE);
    return onLogin ? response : redirectTo('/login', '?reason=idle');
  }

  response.cookies.set(IDLE_COOKIE, String(Date.now()), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: IDLE_LIMIT_MS / 1000,
  });
  return response;
}

export const config = {
  // Everything but static files (they carry no HTML and are cached for a year).
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
