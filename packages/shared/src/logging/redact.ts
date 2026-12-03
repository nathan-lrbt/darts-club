/**
 * Redaction of personal data and secrets before anything is logged or sent to an
 * error tracker (observability spec: "No personal data or secrets in technical logs").
 */
export const REDACTED = '[REDACTED]';

/** Keys whose values are always removed (compared lowercase, without `_`, `-` or spaces). */
const SENSITIVE_KEYS = new Set([
  'password',
  'passwd',
  'pwd',
  'newpassword',
  'pin',
  'code',
  'otp',
  'nonce',
  'email',
  'phone',
  'phonenumber',
  'birthdate',
  'dateofbirth',
  'dob',
  'firstname',
  'lastname',
  'fullname',
  'authorization',
  'cookie',
  'setcookie',
  'body',
  'requestbody',
  'responsebody',
]);

/** Key suffixes that mark secrets (e.g. accessToken, client_secret, x-api-key). */
const SENSITIVE_SUFFIXES = ['token', 'secret', 'password', 'apikey', 'privatekey'];

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g;
const BEARER_PATTERN = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi;
/** Any query-string value: `?a=1&b=2` becomes `?a=[REDACTED]&b=[REDACTED]`. */
const QUERY_VALUE_PATTERN = /([?&][^=&#\s]+=)[^&#\s]*/g;

const MAX_DEPTH = 8;

export function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[\s_-]/g, '');
  return SENSITIVE_KEYS.has(normalized) || SENSITIVE_SUFFIXES.some((s) => normalized.endsWith(s));
}

/** Scrub emails, JWTs, bearer tokens and URL query values from free text. */
export function scrubString(value: string): string {
  return value
    .replace(JWT_PATTERN, REDACTED)
    .replace(BEARER_PATTERN, `$1 ${REDACTED}`)
    .replace(EMAIL_PATTERN, REDACTED)
    .replace(QUERY_VALUE_PATTERN, `$1${REDACTED}`);
}

/** Deep-copy `value`, removing sensitive keys and scrubbing strings. Never mutates input. */
export function redact(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return scrubString(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return '[Truncated]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (value instanceof Error) {
    return {
      name: value.name,
      message: scrubString(value.message),
      ...(value.stack ? { stack: scrubString(value.stack) } : {}),
    };
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1, seen));

  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = isSensitiveKey(key) ? REDACTED : redact(item, depth + 1, seen);
  }
  return out;
}
