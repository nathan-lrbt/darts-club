/**
 * Client logic for the bar's check-in display (task 6.2). The display is not
 * signed in: it proves itself with the device key an admin gave it, kept in
 * localStorage (design decision 13).
 */
export const DEVICE_KEY_STORAGE = 'dartclub.displayDeviceKey';

export interface SupabasePublicConfig {
  url: string;
  publishableKey: string;
}

export type CheckinTokenResult =
  { kind: 'ok'; token: string; expiresAt: Date } | { kind: 'unauthorized' };

/** Calls get_checkin_token. Throws on network or server errors (treated as offline). */
export async function fetchCheckinToken(
  config: SupabasePublicConfig,
  deviceKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CheckinTokenResult> {
  const response = await fetchImpl(`${config.url}/rest/v1/rpc/get_checkin_token`, {
    method: 'POST',
    headers: { apikey: config.publishableKey, 'content-type': 'application/json' },
    body: JSON.stringify({ p_device_key: deviceKey }),
    cache: 'no-store',
  });
  if (response.status === 401 || response.status === 403) return { kind: 'unauthorized' };
  if (!response.ok) throw new Error(`get_checkin_token failed with ${response.status}`);
  const data = (await response.json()) as { token: string; expires_at: string };
  return { kind: 'ok', token: data.token, expiresAt: new Date(data.expires_at) };
}

export const deviceKeyStore = {
  get: (): string | null => window.localStorage.getItem(DEVICE_KEY_STORAGE),
  set: (key: string): void => window.localStorage.setItem(DEVICE_KEY_STORAGE, key.trim()),
  clear: (): void => window.localStorage.removeItem(DEVICE_KEY_STORAGE),
};

/**
 * Pairing link for a new screen. The key travels after '#', which browsers never
 * send to the server, so it stays out of server and proxy logs.
 */
export const pairingLink = (origin: string, key: string): string =>
  `${origin}/display/checkin#key=${key}`;

const LINK_KEY = /^#key=([0-9a-f]{64})$/;

/**
 * On a screen opened from a pairing link: saves the key and removes it from the
 * address bar (and from the browser history entry). Returns whether a key was taken.
 */
export function takeKeyFromLink(
  location: Location = window.location,
  history: History = window.history,
): boolean {
  const match = LINK_KEY.exec(location.hash);
  if (!match) return false;
  deviceKeyStore.set(match[1]!);
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}
