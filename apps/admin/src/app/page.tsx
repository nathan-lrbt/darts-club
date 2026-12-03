import { BackOfficePage } from '@/components/BackOfficePage';
import { bo } from '@/lib/text';

export default function HomePage() {
  return (
    <BackOfficePage adminOnly={false} title={bo.nav.home}>
      <p className="text-cream/80">{bo.home.comingSoon}</p>
    </BackOfficePage>
  );
}
