import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { CHALLENGE_COOKIE, IDLE_COOKIE, IDLE_LIMIT_MS, isIdle } from '@/lib/auth/rules';

/**
 * Runs before back-office pages: refreshes the Supabase session cookies, sends
 * signed-out visitors to the sign-in page and ends personal sessions after 12 hours
 * without a request. These are quick checks only: pages and actions check access
 * again on the server (lib/auth/access.ts), and the database on every call.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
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
  // Not the bar display (device key, no account), the health check or static files.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|display|api/health).*)'],
};
