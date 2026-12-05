/**
 * Cloudflare Turnstile tokens (account-security "Bot protection"): sign-up, sign-in,
 * password reset and new-device code requests carry one. Tokens are single-use, so every
 * request asks for a fresh one. The source is the hidden widget mounted at the app root
 * (src/components/Captcha.tsx); without a site key (local development) there is none and
 * requests go out without a token, which only a stack with CAPTCHA off accepts.
 */
export type CaptchaSource = () => Promise<string | undefined>;

let source: CaptchaSource | null = null;

export function setCaptchaSource(next: CaptchaSource | null): void {
  source = next;
}

/** A fresh token, or undefined when no CAPTCHA is configured or none could be obtained. */
export async function captchaToken(): Promise<string | undefined> {
  return source ? source() : undefined;
}
