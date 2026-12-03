import { Suspense } from 'react';
import { AuthCard } from '@/components/Shell';
import { requireStep } from '@/lib/auth/access';
import { signOut } from '@/lib/auth/actions';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.noAccess.title} · 1205 DART CLUB` };

export async function NoAccess() {
  const access = await requireStep(['player', 'suspended']);
  return (
    <>
      <p className="max-w-sm text-center">
        {access.status === 'player' ? bo.noAccess.player : bo.noAccess.suspended}
      </p>
      <form action={signOut}>
        <button type="submit" className="cursor-pointer underline">
          {bo.signOut}
        </button>
      </form>
    </>
  );
}

export default function NoAccessPage() {
  return (
    <AuthCard title={bo.noAccess.title}>
      <Suspense fallback={null}>
        <NoAccess />
      </Suspense>
    </AuthCard>
  );
}
