import { BackOfficePage } from '@/components/BackOfficePage';
import { ScanScreen } from '@/components/scan/ScanScreen';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.nav.scan} · 1205 DART CLUB` };

export default function Page() {
  return (
    <BackOfficePage adminOnly={false} title={bo.nav.scan}>
      <ScanScreen />
    </BackOfficePage>
  );
}
