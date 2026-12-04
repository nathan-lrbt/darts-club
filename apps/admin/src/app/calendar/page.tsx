import { Suspense } from 'react';
import { BackOfficePage } from '@/components/BackOfficePage';
import { CalendarView, type View } from '@/components/calendar/CalendarView';
import { clubDay, isDay } from '@/lib/calendar/time';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.nav.calendar} · 1205 DART CLUB` };

type Params = Promise<{ view?: string; day?: string }>;

export async function Panel({ searchParams }: { searchParams: Params }) {
  const params = await searchParams;
  const view: View = params.view === 'week' ? 'week' : 'day';
  const day = isDay(params.day) ? params.day : clubDay(new Date());
  return <CalendarView view={view} day={day} />;
}

export default function Page({ searchParams }: { searchParams: Params }) {
  return (
    <BackOfficePage adminOnly={false} title={bo.calendar.title}>
      <Suspense fallback={null}>
        <Panel searchParams={searchParams} />
      </Suspense>
    </BackOfficePage>
  );
}
