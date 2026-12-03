/**
 * What a scanned QR code is (task 6.3; venue-check-in spec):
 * - venue:    dcv1.<window>.<signature>      (bar display, check-in)
 * - player:   dcp1.<player>.<issued>.<sig>   (a player's personal code)
 * - resource: https://<host>/r/<code>        (lane/table sticker or NFC tag)
 *
 * Resource links are accepted from every host in KNOWN_LINK_HOSTS, so stickers
 * printed on an earlier domain keep working. Hosts are configuration, never code.
 */
export type ScannedCode =
  | { type: 'venue'; token: string }
  | { type: 'player'; token: string }
  | { type: 'resource'; code: string }
  | { type: 'unknown' };

const VENUE = /^dcv1\.[0-9]{1,12}\.[A-Za-z0-9_-]{43}$/;
const PLAYER = /^dcp1\.[0-9a-f-]{36}\.[0-9]{1,12}\.[A-Za-z0-9_-]{43}$/;
const RESOURCE_CODE = /^[a-z0-9]{8,24}$/;
export const APP_SCHEME = 'dartclub1205';

/** Parse EXPO_PUBLIC_KNOWN_LINK_HOSTS ("a.example, b.example") into lowercase hosts. */
export function parseKnownHosts(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

function resourceFromUrl(raw: string, knownHosts: readonly string[]): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const fromScheme = url.protocol === `${APP_SCHEME}:`;
  const fromKnownHost =
    url.protocol === 'https:' && knownHosts.includes(url.hostname.toLowerCase());
  if (!fromScheme && !fromKnownHost) return null;
  // dartclub1205://r/<code> parses with host "r"; https links have the path /r/<code>.
  const path = fromScheme ? `/${url.hostname}${url.pathname}` : url.pathname;
  const match = /^\/r\/([^/]+)\/?$/.exec(path);
  return match && RESOURCE_CODE.test(match[1]!) ? match[1]! : null;
}

export function parseScannedCode(raw: string, knownHosts: readonly string[]): ScannedCode {
  const value = raw.trim();
  if (VENUE.test(value)) return { type: 'venue', token: value };
  if (PLAYER.test(value)) return { type: 'player', token: value };
  const code = resourceFromUrl(value, knownHosts);
  return code ? { type: 'resource', code } : { type: 'unknown' };
}
