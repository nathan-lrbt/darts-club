const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/**
 * Cloudflare Turnstile check. Fails closed: without a secret key every request is
 * refused, unless CAPTCHA is explicitly disabled (local development only).
 */
export function createCaptchaVerifier(
  config: { secretKey?: string; disabled: boolean },
  fetchImpl: typeof fetch = fetch,
) {
  return async (token: string | undefined, ip: string | null): Promise<boolean> => {
    if (config.disabled) return true;
    if (!config.secretKey || !token) return false;
    const form = new URLSearchParams({ secret: config.secretKey, response: token });
    if (ip) form.set('remoteip', ip);
    const response = await fetchImpl(SITEVERIFY, { method: 'POST', body: form });
    if (!response.ok) return false;
    const result = (await response.json()) as { success?: boolean };
    return result.success === true;
  };
}
