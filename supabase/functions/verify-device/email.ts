import type { Language } from './handler.ts';

/** The code email, in the player's language. Plain and short: it is read on a phone. */
export function codeEmail(
  code: string,
  language: Language,
): { subject: string; text: string; html: string } {
  const t =
    language === 'en'
      ? {
          subject: `${code} is your 1205 DART CLUB sign-in code`,
          intro: 'Enter this code in the app to confirm it is you signing in on a new device:',
          outro: 'It expires in 10 minutes. If you did not try to sign in, change your password.',
        }
      : {
          subject: `${code} est votre code de connexion 1205 DART CLUB`,
          intro:
            "Saisissez ce code dans l'app pour confirmer que c'est bien vous sur ce nouvel appareil :",
          outro: "Il expire dans 10 minutes. Si ce n'était pas vous, changez votre mot de passe.",
        };
  return {
    subject: t.subject,
    text: `${t.intro}\n\n${code}\n\n${t.outro}`,
    html: `<p>${t.intro}</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p>${t.outro}</p>`,
  };
}

export interface MailConfig {
  brevoApiKey?: string;
  mailpitUrl?: string;
  fromEmail: string;
  fromName: string;
}

/**
 * Sends through Brevo when an API key is set (staging, production), or through the
 * local Supabase mail catcher (Mailpit) in development. Fails if neither is set.
 */
export function createMailer(config: MailConfig, fetchImpl: typeof fetch = fetch) {
  return async (to: string, code: string, language: Language): Promise<void> => {
    const { subject, text, html } = codeEmail(code, language);
    let response: Response;
    if (config.brevoApiKey) {
      response = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': config.brevoApiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { email: config.fromEmail, name: config.fromName },
          to: [{ email: to }],
          subject,
          textContent: text,
          htmlContent: html,
        }),
      });
    } else if (config.mailpitUrl) {
      response = await fetchImpl(`${config.mailpitUrl}/api/v1/send`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          From: { Email: config.fromEmail, Name: config.fromName },
          To: [{ Email: to }],
          Subject: subject,
          Text: text,
          HTML: html,
        }),
      });
    } else {
      throw new Error('no mail transport configured');
    }
    if (!response.ok) throw new Error(`mail transport returned ${response.status}`);
  };
}
