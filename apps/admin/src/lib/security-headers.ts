/**
 * Security headers for every back-office response (design decision on security
 * headers, task 4.12). Built per request in the proxy because the Content-Security-
 * Policy carries a fresh nonce: Next.js reads it from the request's CSP header and
 * adds it to its own scripts. Caddy sets HSTS again in front of the app; both use the
 * same value.
 */

/**
 * Where the camera stays blocked: the bar display and the API. Back-office pages
 * allow it for our own origin only, because staff reach the scan screen by client-side
 * navigation (after sign-in, from the menu), and a document keeps the policy of the
 * page it was first loaded as. Only the scan screen asks for the camera.
 */
export const NO_CAMERA_PATHS = ['/display', '/api'] as const;

export type HeaderSettings = {
  /** Development needs eval (React debugging) and inline styles (dev overlay). */
  dev: boolean;
  /** Whether the visitor reached us over HTTPS (directly or through Caddy). */
  https: boolean;
  /** Supabase address the bar display calls from the browser. */
  supabaseUrl?: string;
  /** Public Sentry DSN: errors and CSP violation reports are sent there. */
  sentryDsn?: string;
  /** Cloudflare Turnstile is on (a site key is set): its script and frame are allowed. */
  captcha?: boolean;
};

/** The Turnstile site key (public), read at request time; unset in local development. */
export const captchaSiteKey = (): string | undefined => process.env.TURNSTILE_SITE_KEY || undefined;

/** Where the Turnstile widget comes from (script and iframe). */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

/**
 * Pages are partly prerendered (Cache Components): their static shell is built once,
 * before any request, so its script tags cannot carry the per-request nonce. Script
 * files are therefore allowed from our own origin ('self', which only serves our
 * build output), and the one inline script React writes into every shell is allowed
 * by its hash. Every other inline script needs the nonce. The browser tests fail on
 * any CSP violation, so a React update that changes this script is caught.
 */
export const REACT_SHELL_TIME_SCRIPT_HASH = "'sha256-7mu4H06fwDCjmnxxr/xNHyuQC6pLTHr4M2E4jXw5WZs='";

/** 128 random bits, base64: unguessable and only valid for one response. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

const originOf = (url: string | undefined): string | null => {
  if (!url) return null;
  try {
    const { protocol, origin } = new URL(url);
    return protocol === 'https:' || protocol === 'http:' ? origin : null;
  } catch {
    return null;
  }
};

/** Sentry's endpoint for CSP violation reports, derived from the public DSN. */
export function sentryReportUri(dsn: string | undefined): string | null {
  if (!dsn) return null;
  try {
    const url = new URL(dsn);
    const project = url.pathname.replace(/^\/+/, '');
    if (url.protocol !== 'https:' || !url.username || !/^\d+$/.test(project)) return null;
    return `${url.origin}/api/${project}/security/?sentry_key=${url.username}`;
  } catch {
    return null;
  }
}

export function contentSecurityPolicy(nonce: string, settings: HeaderSettings): string {
  const supabase = originOf(settings.supabaseUrl);
  // Realtime (the live calendar) uses the same host over WebSocket: ws for http,
  // wss for https.
  const realtime = supabase?.replace(/^http/, 'ws') ?? null;
  const connect = ["'self'", supabase, realtime, originOf(settings.sentryDsn)];
  const report = sentryReportUri(settings.sentryDsn);
  const captcha = settings.captcha ? ` ${TURNSTILE_ORIGIN}` : '';
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' ${REACT_SHELL_TIME_SCRIPT_HASH}${captcha}${settings.dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' ${settings.dev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' data: blob:",
    "font-src 'self'",
    ...(settings.captcha ? [`frame-src ${TURNSTILE_ORIGIN}`] : []),
    `connect-src ${[...new Set(connect.filter(Boolean))].join(' ')}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(settings.https ? ['upgrade-insecure-requests'] : []),
    ...(report ? [`report-uri ${report}`] : []),
  ];
  return directives.join('; ');
}

const usesCamera = (pathname: string) =>
  !NO_CAMERA_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

export function permissionsPolicy(pathname: string): string {
  return [
    `camera=${usesCamera(pathname) ? '(self)' : '()'}`,
    'microphone=()',
    'geolocation=()',
    'payment=()',
    'usb=()',
    'browsing-topics=()',
  ].join(', ');
}

/** Every header except the CSP's request copy, for one response. */
export function securityHeaders(
  pathname: string,
  nonce: string,
  settings: HeaderSettings,
): Record<string, string> {
  return {
    'Content-Security-Policy': contentSecurityPolicy(nonce, settings),
    'Permissions-Policy': permissionsPolicy(pathname),
    'Referrer-Policy': 'strict-origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  };
}

/** Settings from the server environment and the incoming request. */
export function headerSettings(request: Request): HeaderSettings {
  const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  return {
    dev: process.env.NODE_ENV === 'development',
    https: (forwarded ?? new URL(request.url).protocol.replace(':', '')) === 'https',
    supabaseUrl: process.env.SUPABASE_URL,
    sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    captcha: Boolean(captchaSiteKey()),
  };
}
