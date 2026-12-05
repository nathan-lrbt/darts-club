import { useCallback, useEffect, useRef, useState, type ComponentType, type Ref } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView as NativeWebView, type WebViewMessageEvent } from 'react-native-webview';
import { colors, spacing } from '@dartclub/shared/theme';
import { setCaptchaSource } from '@/lib/captcha';
import { i18n } from '@/lib/i18n';

interface WebViewHandle {
  injectJavaScript(script: string): void;
}

/**
 * The props used here. react-native-webview 14 declares its props as the intersection of
 * the iOS, Android and Windows ones, which this React Native version's types reduce to
 * `never`; the component itself works on both platforms.
 */
const WebView = NativeWebView as unknown as ComponentType<{
  ref?: Ref<WebViewHandle>;
  source: { html: string; baseUrl: string };
  originWhitelist: string[];
  onMessage: (event: WebViewMessageEvent) => void;
  javaScriptEnabled: boolean;
  setSupportMultipleWindows: boolean;
  style: StyleProp<ViewStyle>;
}>;

/** How long a request waits for a token before going out without one (then refused). */
export const CAPTCHA_TIMEOUT_MS = 30_000;

/**
 * The widget page. Turnstile only runs on the hostnames listed for the site key, so the
 * page is loaded with one of them as its base URL (EXPO_PUBLIC_TURNSTILE_ORIGIN).
 * `execution: 'execute'` with a reset before each run gives one fresh token per request.
 */
export function turnstilePage(siteKey: string, language: string): string {
  return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body{margin:0;background:transparent;display:flex;justify-content:center}</style>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstile" async defer></script>
</head><body><div id="widget"></div><script>
var id = null;
function post(message) { window.ReactNativeWebView.postMessage(JSON.stringify(message)); }
function onTurnstile() {
  id = turnstile.render('#widget', {
    sitekey: ${JSON.stringify(siteKey)},
    language: ${JSON.stringify(language)},
    execution: 'execute',
    appearance: 'interaction-only',
    callback: function (token) { post({ type: 'token', token: token }); },
    'error-callback': function () { post({ type: 'error' }); return true; },
    'before-interactive-callback': function () { post({ type: 'interactive' }); },
    'after-interactive-callback': function () { post({ type: 'done' }); }
  });
  post({ type: 'ready' });
}
window.getToken = function () {
  if (id === null) { post({ type: 'error' }); return; }
  turnstile.reset(id);
  turnstile.execute(id);
};
</script></body></html>`;
}

type Message = { type: 'ready' | 'token' | 'error' | 'interactive' | 'done'; token?: string };

/**
 * Hidden Turnstile widget, mounted once at the root. It becomes visible only when
 * Cloudflare asks the person to interact. Without a site key and origin it renders
 * nothing and no token is ever sent (local development).
 */
export function CaptchaHost({
  siteKey = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY,
  origin = process.env.EXPO_PUBLIC_TURNSTILE_ORIGIN,
}: {
  siteKey?: string;
  origin?: string;
}) {
  const web = useRef<WebViewHandle>(null);
  const ready = useRef(false);
  const waiting = useRef<((token: string | undefined) => void)[]>([]);
  const [interactive, setInteractive] = useState(false);
  const enabled = Boolean(siteKey && origin);

  const run = useCallback(() => web.current?.injectJavaScript('window.getToken(); true;'), []);

  /** Answers every waiting request with the same result (a token serves one of them). */
  const answer = useCallback((token: string | undefined) => {
    const [first, ...others] = waiting.current;
    waiting.current = [];
    first?.(token);
    for (const next of others) next(undefined);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    setCaptchaSource(
      () =>
        new Promise<string | undefined>((resolve) => {
          const timer = setTimeout(() => {
            waiting.current = waiting.current.filter((w) => w !== done);
            resolve(undefined);
          }, CAPTCHA_TIMEOUT_MS);
          function done(token: string | undefined) {
            clearTimeout(timer);
            resolve(token);
          }
          waiting.current.push(done);
          if (waiting.current.length === 1 && ready.current) run();
        }),
    );
    return () => {
      setCaptchaSource(null);
      answer(undefined);
    };
  }, [enabled, answer, run]);

  const onMessage = (event: WebViewMessageEvent) => {
    let message: Message;
    try {
      message = JSON.parse(event.nativeEvent.data) as Message;
    } catch {
      return;
    }
    switch (message.type) {
      case 'ready':
        ready.current = true;
        if (waiting.current.length > 0) run();
        break;
      case 'token':
        setInteractive(false);
        answer(message.token);
        break;
      case 'error':
        setInteractive(false);
        answer(undefined);
        break;
      case 'interactive':
        setInteractive(true);
        break;
      case 'done':
        setInteractive(false);
        break;
    }
  };

  if (!enabled) return null;
  return (
    <View
      style={interactive ? styles.visible : styles.hidden}
      pointerEvents={interactive ? 'auto' : 'none'}
      testID="captcha-host"
    >
      <WebView
        ref={web}
        source={{
          html: turnstilePage(siteKey!, i18n.language === 'en' ? 'en' : 'fr'),
          baseUrl: origin!,
        }}
        originWhitelist={['https://*']}
        onMessage={onMessage}
        javaScriptEnabled
        setSupportMultipleWindows={false}
        style={styles.web}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, bottom: 0, left: 0 },
  visible: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 90,
    paddingVertical: spacing.sm,
    backgroundColor: colors.ink,
  },
  web: { flex: 1, backgroundColor: 'transparent' },
});
