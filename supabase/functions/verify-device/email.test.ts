import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { codeEmail, createMailer } from './email.ts';

function recorder(status = 200) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return new Response('{}', { status });
  }) as unknown as typeof fetch;
  return { requests, fetchImpl };
}

const from = { fromEmail: 'club@example.test', fromName: '1205 DART CLUB' };

Deno.test('codeEmail is written in French or English with the code', () => {
  const fr = codeEmail('123456', 'fr');
  assertStringIncludes(fr.subject, 'code de connexion');
  assertStringIncludes(fr.text, '123456');
  assertStringIncludes(fr.html, '10 minutes');
  assertStringIncludes(codeEmail('654321', 'en').subject, '654321 is your');
});

Deno.test('sends through Brevo when an API key is set', async () => {
  const { requests, fetchImpl } = recorder();
  await createMailer({ ...from, brevoApiKey: 'k', mailpitUrl: 'http://mailpit' }, fetchImpl)(
    'p@example.test',
    '1',
    'fr',
  );
  assertEquals(requests[0]!.url, 'https://api.brevo.com/v3/smtp/email');
  assertEquals((requests[0]!.init.headers as Record<string, string>)['api-key'], 'k');
  const body = JSON.parse(String(requests[0]!.init.body));
  assertEquals(
    [body.to, body.sender],
    [[{ email: 'p@example.test' }], { email: 'club@example.test', name: '1205 DART CLUB' }],
  );
});

Deno.test('sends through the local mail catcher otherwise', async () => {
  const { requests, fetchImpl } = recorder();
  await createMailer({ ...from, mailpitUrl: 'http://mailpit:8025' }, fetchImpl)(
    'p@example.test',
    '1',
    'en',
  );
  assertEquals(requests[0]!.url, 'http://mailpit:8025/api/v1/send');
  assertEquals(JSON.parse(String(requests[0]!.init.body)).To, [{ Email: 'p@example.test' }]);
});

Deno.test('fails without a transport or when sending fails', async () => {
  await assertRejects(() => createMailer(from)('p', '1', 'fr'), Error, 'no mail transport');
  const { fetchImpl } = recorder(500);
  await assertRejects(
    () => createMailer({ ...from, brevoApiKey: 'k' }, fetchImpl)('p', '1', 'fr'),
    Error,
    '500',
  );
});
