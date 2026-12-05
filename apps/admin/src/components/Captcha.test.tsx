import { render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Captcha, TURNSTILE_SCRIPT } from './Captcha';

const script = vi.hoisted(() => ({ loaded: true, src: '' }));
vi.mock('next/script', () => ({
  default: function Script({ src, onReady }: { src: string; onReady?: () => void }) {
    script.src = src;
    useEffect(() => {
      if (script.loaded) onReady?.();
    }, [onReady]);
    return null;
  },
}));

const turnstile = { render: vi.fn(() => 'w1'), reset: vi.fn(), remove: vi.fn() };

beforeEach(() => {
  script.loaded = true;
  window.turnstile = turnstile;
});
afterEach(() => {
  vi.clearAllMocks();
  delete window.turnstile;
});

describe('Captcha', () => {
  it('renders nothing without a site key (local development)', () => {
    const { container } = render(<Captcha />);
    expect(container.innerHTML).toBe('');
    expect(turnstile.render).not.toHaveBeenCalled();
  });

  it('renders an invisible widget that fills the captchaToken field', () => {
    render(<Captcha siteKey="0x4AAA" />);
    expect(script.src).toBe(TURNSTILE_SCRIPT);
    expect(turnstile.render).toHaveBeenCalledWith(screen.getByTestId('captcha'), {
      sitekey: '0x4AAA',
      appearance: 'interaction-only',
      'response-field-name': 'captchaToken',
      language: 'fr',
    });
  });

  it('asks for a fresh token after each answer of the form, and cleans up', () => {
    const first = { error: 'x' };
    const view = render(<Captcha siteKey="0x4AAA" resetKey={first} />);
    view.rerender(<Captcha siteKey="0x4AAA" resetKey={first} />);
    expect(turnstile.reset).not.toHaveBeenCalled();
    view.rerender(<Captcha siteKey="0x4AAA" resetKey={{ error: 'y' }} />);
    expect(turnstile.reset).toHaveBeenCalledWith('w1');
    view.unmount();
    expect(turnstile.remove).toHaveBeenCalledWith('w1');
  });

  it('waits for the script before rendering', () => {
    script.loaded = false;
    const view = render(<Captcha siteKey="0x4AAA" resetKey={1} />);
    expect(turnstile.render).not.toHaveBeenCalled();
    view.rerender(<Captcha siteKey="0x4AAA" resetKey={2} />);
    expect(turnstile.reset).not.toHaveBeenCalled();
  });

  it('does nothing if the script loaded without its global', () => {
    delete window.turnstile;
    render(<Captcha siteKey="0x4AAA" />);
    expect(turnstile.render).not.toHaveBeenCalled();
  });
});
