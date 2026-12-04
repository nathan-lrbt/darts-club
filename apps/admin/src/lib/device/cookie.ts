import 'server-only';

/** The device secret, readable only by the server and sent only to /device pages. */
export const DEVICE_COOKIE = 'dc_device';
export const DEVICE_SECRET = /^[0-9a-f]{64}$/;

export const deviceCookieOptions = () => ({
  httpOnly: true,
  sameSite: 'strict' as const,
  path: '/device',
  // Secure off only in development, where a tablet may reach the dev server over http.
  secure: process.env.NODE_ENV === 'production',
  maxAge: 365 * 24 * 60 * 60,
});
