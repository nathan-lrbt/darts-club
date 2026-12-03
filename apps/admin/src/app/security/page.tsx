import { Suspense } from 'react';
import { BackOfficePage } from '@/components/BackOfficePage';
import { SecurityPanel } from '@/components/SecurityPanel';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.nav.security} · 1205 DART CLUB` };

export async function Panel({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const { done } = await searchParams;
  return <SecurityPanel done={done} />;
}

export default function Page({ searchParams }: PageProps<'/security'>) {
  return (
    <BackOfficePage adminOnly={false} title={bo.nav.security}>
      <Suspense fallback={null}>
        <Panel searchParams={searchParams as Promise<{ done?: string }>} />
      </Suspense>
    </BackOfficePage>
  );
}
