import { resources } from '@dartclub/shared/i18n';
import { AuthCard } from '@/components/Shell';

const fr = resources.fr.translation.backoffice.emailConfirmed;
const en = resources.en.translation.backoffice.emailConfirmed;

export const metadata = { title: `${fr.title} · 1205 DART CLUB` };

/**
 * Where an email-change confirmation link lands (the Auth Site URL). Players reach it, not
 * staff, and its language is unknown, so it says the same in French and English. It never
 * reads the tokens Supabase adds to the address.
 */
export default function EmailConfirmedPage() {
  return (
    <AuthCard title={`${fr.title} / ${en.title}`}>
      {[fr, en].map((text, i) => (
        <div key={i} lang={i === 0 ? 'fr' : 'en'} className="max-w-sm space-y-2 text-center">
          <p className="font-semibold">{text.done}</p>
          <p>{text.both}</p>
          <p>{text.back}</p>
        </div>
      ))}
    </AuthCard>
  );
}
