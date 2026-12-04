import { Suspense } from 'react';
import { BackOfficePage } from '@/components/BackOfficePage';
import { ConfigTabs } from '@/components/config/ConfigTabs';
import { ResourcesPanel } from '@/components/config/ResourcesPanel';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.config.tabs.resources} · 1205 DART CLUB` };

export default function Page() {
  return (
    <BackOfficePage adminOnly={true} title={bo.nav.settings}>
      <ConfigTabs current="resources" />
      <Suspense fallback={null}>
        <ResourcesPanel />
      </Suspense>
    </BackOfficePage>
  );
}
