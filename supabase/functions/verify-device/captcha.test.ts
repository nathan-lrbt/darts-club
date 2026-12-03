import { assertEquals } from '@std/assert';
import { createCaptchaVerifier } from './captcha.ts';

function respond(status: number, body: unknown) {
  const forms: URLSearchParams[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    forms.push(init.body as URLSearchParams);
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { forms, fetchImpl };
}

Deno.test('accepts a token Cloudflare confirms, sending the IP', async () => {
  const { forms, fetchImpl } = respond(200, { success: true });
  assertEquals(
    await createCaptchaVerifier({ secretKey: 's', disabled: false }, fetchImpl)('tok', '1.2.3.4'),
    true,
  );
  assertEquals(
    [forms[0]!.get('secret'), forms[0]!.get('response'), forms[0]!.get('remoteip')],
    ['s', 'tok', '1.2.3.4'],
  );
});

Deno.test('rejects refused tokens and Cloudflare errors', async () => {
  assertEquals(
    await createCaptchaVerifier(
      { secretKey: 's', disabled: false },
      respond(200, { success: false }).fetchImpl,
    )('t', null),
    false,
  );
  assertEquals(
    await createCaptchaVerifier({ secretKey: 's', disabled: false }, respond(500, {}).fetchImpl)(
      't',
      null,
    ),
    false,
  );
  const { forms, fetchImpl } = respond(200, { success: true });
  await createCaptchaVerifier({ secretKey: 's', disabled: false }, fetchImpl)('t', null);
  assertEquals(forms[0]!.has('remoteip'), false);
});

Deno.test('fails closed without a secret key or token', async () => {
  const { forms, fetchImpl } = respond(200, { success: true });
  assertEquals(await createCaptchaVerifier({ disabled: false }, fetchImpl)('t', null), false);
  assertEquals(
    await createCaptchaVerifier({ secretKey: 's', disabled: false }, fetchImpl)(undefined, null),
    false,
  );
  assertEquals(forms.length, 0);
});

Deno.test('can be disabled explicitly for local development', async () => {
  assertEquals(await createCaptchaVerifier({ disabled: true })(undefined, null), true);
});
