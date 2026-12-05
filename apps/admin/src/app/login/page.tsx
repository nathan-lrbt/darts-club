import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/Shell';
import { LoginForm } from '@/components/forms';
import { getAccess } from '@/lib/auth/access';
import { signIn } from '@/lib/auth/actions';
import { pathFor } from '@/lib/auth/rules';
import { captchaSiteKey } from '@/lib/security-headers';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.signIn.title} · 1205 DART CLUB` };

export async function LoginGate({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const access = await getAccess();
  if (access.status !== 'signedOut') redirect(pathFor(access));
  const { reason } = await searchParams;
  return <LoginForm action={signIn} idle={reason === 'idle'} captchaSiteKey={captchaSiteKey()} />;
}

export default function LoginPage({ searchParams }: PageProps<'/login'>) {
  return (
    <AuthCard title={bo.signIn.title}>
      <Suspense fallback={null}>
        <LoginGate searchParams={searchParams as Promise<{ reason?: string }>} />
      </Suspense>
    </AuthCard>
  );
}
