import { Suspense } from 'react';
import { BackOfficePage } from '@/components/BackOfficePage';
import { ConfigTabs } from '@/components/config/ConfigTabs';
import { HoursPanel } from '@/components/config/HoursPanel';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.config.tabs.hours} · 1205 DART CLUB` };

export default function Page() {
  return (
    <BackOfficePage adminOnly={true} title={bo.nav.settings}>
      <ConfigTabs current="hours" />
      <Suspense fallback={null}>
        <HoursPanel />
      </Suspense>
    </BackOfficePage>
  );
}
