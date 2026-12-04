import { Suspense } from 'react';
import { BackOfficePage } from '@/components/BackOfficePage';
import { DisplayDevices } from '@/components/devices/DisplayDevices';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.nav.devices} · 1205 DART CLUB` };

export async function Panel({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const { done } = await searchParams;
  return <DisplayDevices done={done} />;
}

export default function Page({ searchParams }: PageProps<'/devices'>) {
  return (
    <BackOfficePage adminOnly={true} title={bo.nav.devices}>
      <Suspense fallback={null}>
        <Panel searchParams={searchParams as Promise<{ done?: string }>} />
      </Suspense>
    </BackOfficePage>
  );
}
