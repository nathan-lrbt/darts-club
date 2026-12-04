import { Suspense } from 'react';
import { BackOfficePage } from '@/components/BackOfficePage';
import { ConfigTabs } from '@/components/config/ConfigTabs';
import { SettingsPanel } from '@/components/config/SettingsPanel';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.config.tabs.settings} · 1205 DART CLUB` };

export default function Page() {
  return (
    <BackOfficePage adminOnly={true} title={bo.nav.settings}>
      <ConfigTabs current="settings" />
      <Suspense fallback={null}>
        <SettingsPanel />
      </Suspense>
    </BackOfficePage>
  );
}
