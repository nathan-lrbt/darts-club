import { Suspense } from 'react';
import { AuthCard } from '@/components/Shell';
import { ChallengeForm, EnrollForm } from '@/components/forms';
import { requireStep } from '@/lib/auth/access';
import { beginEnrollment, verifyCode } from '@/lib/auth/actions';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.mfa.challengeTitle} · 1205 DART CLUB` };

/** Second step: set up the authenticator, or enter its code. */
export async function MfaStep() {
  const access = await requireStep(['enroll', 'challenge']);
  if (access.status === 'enroll') {
    return <EnrollForm begin={beginEnrollment} action={verifyCode} />;
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.mfa.listFactors();
  const factors = (data?.totp ?? []).map((f) => ({ id: f.id, name: f.friendly_name ?? f.id }));
  return <ChallengeForm action={verifyCode} factors={factors} />;
}

export default function MfaPage() {
  return (
    <AuthCard title={bo.mfa.challengeTitle}>
      <Suspense fallback={null}>
        <MfaStep />
      </Suspense>
    </AuthCard>
  );
}
