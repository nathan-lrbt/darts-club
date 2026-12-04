import Link from 'next/link';
import { bo } from '@/lib/text';

const TABS = [
  { href: '/settings', key: 'settings' },
  { href: '/settings/resources', key: 'resources' },
  { href: '/settings/hours', key: 'hours' },
] as const;

/** Links between the three configuration pages. */
export function ConfigTabs({ current }: { current: (typeof TABS)[number]['key'] }) {
  return (
    <nav aria-label={bo.nav.settings} className="mb-4 flex gap-4 border-b border-gold/30 pb-2">
      {TABS.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={tab.key === current ? 'page' : undefined}
          className={tab.key === current ? 'font-semibold text-gold' : 'text-cream/80 underline'}
        >
          {bo.config.tabs[tab.key]}
        </Link>
      ))}
    </nav>
  );
}
