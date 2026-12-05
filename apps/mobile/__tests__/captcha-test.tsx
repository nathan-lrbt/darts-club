import { act, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { CAPTCHA_TIMEOUT_MS, CaptchaHost, turnstilePage } from '@/components/Captcha';
import { captchaToken, setCaptchaSource } from '@/lib/captcha';

const webview = (
  jest.requireMock('react-native-webview') as {
    __webview: {
      props: { source: { html: string; baseUrl: string }; onMessage: (e: unknown) => void } | null;
      injectJavaScript: jest.Mock;
    };
  }
).__webview;

const send = async (message: unknown) =>
  act(async () => {
    webview.props!.onMessage({
      nativeEvent: { data: typeof message === 'string' ? message : JSON.stringify(message) },
    });
  });
const host = () => StyleSheet.flatten(screen.getByTestId('captcha-host').props.style);

beforeEach(() => {
  webview.injectJavaScript.mockClear();
  webview.props = null;
});
afterEach(() => setCaptchaSource(null));

describe('captchaToken', () => {
  it('has no token without a source, and asks the source otherwise', async () => {
    await expect(captchaToken()).resolves.toBeUndefined();
    setCaptchaSource(async () => 'tok');
    await expect(captchaToken()).resolves.toBe('tok');
    setCaptchaSource(null);
    await expect(captchaToken()).resolves.toBeUndefined();
  });
});

describe('turnstilePage', () => {
  it('renders the widget for one fresh token per request', () => {
    const html = turnstilePage('0x4AAA', 'fr');
    expect(html).toContain('sitekey: "0x4AAA"');
    expect(html).toContain('language: "fr"');
    expect(html).toContain("execution: 'execute'");
    expect(html).toContain("appearance: 'interaction-only'");
    expect(html).toContain('turnstile.reset(id);');
  });
});

describe('CaptchaHost', () => {
  it('renders nothing and gives no token without a site key and origin', async () => {
    await render(<CaptchaHost siteKey="" origin="https://staging.example.test" />);
    expect(screen.queryByTestId('captcha-host')).toBeNull();
    await expect(captchaToken()).resolves.toBeUndefined();
    await render(<CaptchaHost siteKey="0x4AAA" origin="" />);
    expect(screen.queryByTestId('captcha-host')).toBeNull();
  });

  it('loads the widget from the allowed origin, hidden', async () => {
    await render(<CaptchaHost siteKey="0x4AAA" origin="https://staging.example.test" />);
    expect(webview.props!.source.baseUrl).toBe('https://staging.example.test');
    expect(webview.props!.source.html).toContain('sitekey: "0x4AAA"');
    expect(host().opacity).toBe(0);
  });

  it('waits for the page, then runs the widget once per request', async () => {
    await render(<CaptchaHost siteKey="0x4AAA" origin="https://staging.example.test" />);
    const first = captchaToken();
    expect(webview.injectJavaScript).not.toHaveBeenCalled();
    await send({ type: 'ready' });
    expect(webview.injectJavaScript).toHaveBeenCalledWith('window.getToken(); true;');
    await send({ type: 'token', token: 'abc' });
    await expect(first).resolves.toBe('abc');

    const second = captchaToken();
    expect(webview.injectJavaScript).toHaveBeenCalledTimes(2);
    await send({ type: 'error' });
    await expect(second).resolves.toBeUndefined();
  });

  it('never gives the same token to two requests', async () => {
    await render(<CaptchaHost siteKey="0x4AAA" origin="https://staging.example.test" />);
    await send({ type: 'ready' });
    const one = captchaToken();
    const two = captchaToken();
    expect(webview.injectJavaScript).toHaveBeenCalledTimes(1);
    await send({ type: 'token', token: 'abc' });
    await expect(one).resolves.toBe('abc');
    await expect(two).resolves.toBeUndefined();
  });

  it('shows the widget only while Cloudflare needs an interaction', async () => {
    await render(<CaptchaHost siteKey="0x4AAA" origin="https://staging.example.test" />);
    await send({ type: 'interactive' });
    expect(host().height).toBe(90);
    await send({ type: 'done' });
    expect(host().opacity).toBe(0);
    await send({ type: 'interactive' });
    await send({ type: 'token', token: 'abc' });
    expect(host().opacity).toBe(0);
    await send({ type: 'interactive' });
    await send({ type: 'error' });
    expect(host().opacity).toBe(0);
  });

  it('gives up after the timeout, and ignores unreadable messages', async () => {
    jest.useFakeTimers();
    try {
      await render(<CaptchaHost siteKey="0x4AAA" origin="https://staging.example.test" />);
      const late = captchaToken();
      await send('not json');
      await act(async () => jest.advanceTimersByTime(CAPTCHA_TIMEOUT_MS));
      await expect(late).resolves.toBeUndefined();
      // A token arriving afterwards finds nobody waiting.
      await send({ type: 'token', token: 'abc' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('answers waiting requests and stops giving tokens when unmounted', async () => {
    const view = await render(
      <CaptchaHost siteKey="0x4AAA" origin="https://staging.example.test" />,
    );
    const waiting = captchaToken();
    await act(async () => view.unmount());
    await expect(waiting).resolves.toBeUndefined();
    await expect(captchaToken()).resolves.toBeUndefined();
  });
});
