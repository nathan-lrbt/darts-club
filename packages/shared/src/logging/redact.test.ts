import { describe, expect, it } from 'vitest';
import { isSensitiveKey, redact, REDACTED, scrubString } from './redact';

describe('isSensitiveKey', () => {
  it.each([
    'password',
    'newPassword',
    'pin',
    'PIN',
    'code',
    'otp',
    'email',
    'phone',
    'phone_number',
    'birthdate',
    'date_of_birth',
    'firstName',
    'last-name',
    'authorization',
    'cookie',
    'Set-Cookie',
    'accessToken',
    'refresh_token',
    'client_secret',
    'x-api-key',
    'privateKey',
    'body',
  ])('treats %s as sensitive', (key) => {
    expect(isSensitiveKey(key)).toBe(true);
  });

  it.each([
    'userId',
    'requestId',
    'event',
    'durationMs',
    'status',
    'spinner',
    'shipping',
    'resourceCode',
  ])('keeps %s', (key) => {
    expect(isSensitiveKey(key)).toBe(false);
  });
});

describe('scrubString', () => {
  it('removes email addresses', () => {
    expect(scrubString('sign-up failed for jane.doe+x@example.ch today')).toBe(
      `sign-up failed for ${REDACTED} today`,
    );
  });

  it('removes JWTs and bearer tokens', () => {
    // Built at runtime so no JWT-shaped literal sits in the source (secret scanners).
    const jwt = ['eyJ' + 'hbGciOiJub25lIn0', 'eyJzdWIiOiJ0ZXN0In0', 'fakesignature'].join('.');
    expect(scrubString(`token ${jwt}`)).toBe(`token ${REDACTED}`);
    expect(scrubString('Authorization: Bearer abc.def-123')).toBe(
      `Authorization: Bearer ${REDACTED}`,
    );
  });

  it('removes every URL query value', () => {
    expect(scrubString('GET https://x.test/verify?token=abc123&code=999#top')).toBe(
      `GET https://x.test/verify?token=${REDACTED}&code=${REDACTED}#top`,
    );
  });

  it('leaves ordinary text alone', () => {
    expect(scrubString('booking created on lane E3')).toBe('booking created on lane E3');
  });
});

describe('redact', () => {
  it('removes sensitive keys deeply and scrubs strings, without mutating input', () => {
    const input = {
      userId: 'u-1',
      profile: { email: 'a@b.ch', birthdate: '2008-01-01', nickname: 'Bullseye' },
      url: '/reset?token=t',
      list: [{ pin: '123456' }, 'mail me at c@d.ch'],
    };
    const copy = structuredClone(input);
    expect(redact(input)).toEqual({
      userId: 'u-1',
      profile: { email: REDACTED, birthdate: REDACTED, nickname: 'Bullseye' },
      url: `/reset?token=${REDACTED}`,
      list: [{ pin: REDACTED }, `mail me at ${REDACTED}`],
    });
    expect(input).toEqual(copy);
  });

  it('serialises errors without leaking personal data', () => {
    const err = new Error('duplicate key for x@y.ch');
    const out = redact(err) as { name: string; message: string; stack?: string };
    expect(out.name).toBe('Error');
    expect(out.message).toBe(`duplicate key for ${REDACTED}`);
    expect(out.stack).not.toContain('x@y.ch');
  });

  it('handles errors without stack, dates, primitives, circular and deep values', () => {
    const noStack = new Error('boom');
    noStack.stack = undefined;
    expect(redact(noStack)).toEqual({ name: 'Error', message: 'boom' });
    expect(redact(new Date('2026-01-02T03:04:05Z'))).toBe('2026-01-02T03:04:05.000Z');
    expect(redact(42)).toBe(42);
    expect(redact(null)).toBe(null);
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    expect(redact(circular)).toEqual({ a: 1, self: '[Circular]' });
    let deep: Record<string, unknown> = { v: 'end' };
    for (let i = 0; i < 10; i++) deep = { d: deep };
    expect(JSON.stringify(redact(deep))).toContain('[Truncated]');
  });
});
