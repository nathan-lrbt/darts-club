import { BackOfficePage } from '@/components/BackOfficePage';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.nav.security} · 1205 DART CLUB` };

export default function Page() {
  return <BackOfficePage adminOnly={false} title={bo.nav.security} />;
}
