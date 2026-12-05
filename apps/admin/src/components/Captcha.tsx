'use client';

import Script from 'next/script';
import { useEffect, useRef, useState } from 'react';

interface Turnstile {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

export const TURNSTILE_SCRIPT =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/**
 * Cloudflare Turnstile (account-security "Bot protection"). Adds a `captchaToken` field to
 * the enclosing form; it stays invisible unless Cloudflare needs an interaction. Tokens
 * are single-use, so the widget is reset each time `resetKey` changes (every answer of the
 * form's action). Without a site key (local development) nothing is rendered.
 */
export function Captcha({ siteKey, resetKey }: { siteKey?: string; resetKey?: unknown }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const turnstile = window.turnstile;
    if (!siteKey || !loaded || !box.current || !turnstile) return;
    const id = turnstile.render(box.current, {
      sitekey: siteKey,
      appearance: 'interaction-only',
      'response-field-name': 'captchaToken',
      language: 'fr',
    });
    widget.current = id;
    return () => {
      turnstile.remove(id);
      widget.current = null;
    };
  }, [siteKey, loaded]);

  const previous = useRef(resetKey);
  useEffect(() => {
    if (previous.current === resetKey) return;
    previous.current = resetKey;
    if (widget.current) window.turnstile?.reset(widget.current);
  }, [resetKey]);

  if (!siteKey) return null;
  return (
    <>
      <Script src={TURNSTILE_SCRIPT} strategy="afterInteractive" onReady={() => setLoaded(true)} />
      <div ref={box} data-testid="captcha" />
    </>
  );
}
