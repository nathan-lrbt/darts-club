import { Suspense, type ReactNode } from 'react';
import { requireAdmin, requireStaff } from '@/lib/auth/access';
import { bo } from '@/lib/text';
import { Shell } from './Shell';

/** A back-office page: checks access on the server, then renders inside the shell. */
export async function Guarded({
  adminOnly,
  title,
  children,
}: {
  adminOnly: boolean;
  title: string;
  children?: ReactNode;
}) {
  const access = adminOnly ? await requireAdmin() : await requireStaff();
  return (
    <Shell role={access.role} email={access.email} title={title}>
      {children ?? <p className="text-cream/80">{bo.home.comingSoon}</p>}
    </Shell>
  );
}

export function BackOfficePage(props: { adminOnly: boolean; title: string; children?: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Guarded {...props} />
    </Suspense>
  );
}
