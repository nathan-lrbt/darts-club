import { Suspense } from 'react';
import { AuthCard } from '@/components/Shell';
import { ReauthForm } from '@/components/forms';
import { myFactors, requireStaff } from '@/lib/auth/access';
import { safeNext } from '@/lib/auth/rules';
import { reauthenticate } from '@/lib/auth/security-actions';
import { captchaSiteKey } from '@/lib/security-headers';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.reauth.title} · 1205 DART CLUB` };

export async function ReauthStep({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  await requireStaff();
  const { next } = await searchParams;
  return (
    <ReauthForm
      action={reauthenticate}
      factors={await myFactors()}
      next={safeNext(next)}
      captchaSiteKey={captchaSiteKey()}
    />
  );
}

export default function ReauthPage({ searchParams }: PageProps<'/reauth'>) {
  return (
    <AuthCard title={bo.reauth.title}>
      <Suspense fallback={null}>
        <ReauthStep searchParams={searchParams as Promise<{ next?: string }>} />
      </Suspense>
    </AuthCard>
  );
}
