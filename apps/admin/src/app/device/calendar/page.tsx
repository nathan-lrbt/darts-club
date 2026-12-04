import { Suspense } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { CalendarView, type CalendarMode, type View } from '@/components/calendar/CalendarView';
import { UnlockedBar } from '@/components/device/DeviceScreen';
import { IdleLock } from '@/components/device/IdleLock';
import { clubDay, isDay } from '@/lib/calendar/time';
import { keepUnlocked, lockDevice } from '@/lib/device/actions';
import {
  deviceBlockResources,
  deviceBook,
  deviceRemoveBlock,
  deviceSetBookingStatus,
} from '@/lib/device/calendar';
import { loadDeviceCalendar } from '@/lib/device/calendar-data';
import { loadDeviceSession } from '@/lib/device/session';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.calendar.title} · 1205 DART CLUB` };

const DEVICE_CALENDAR: CalendarMode = {
  base: '/device/calendar',
  load: loadDeviceCalendar,
  book: deviceBook,
  setStatus: deviceSetBookingStatus,
  block: deviceBlockResources,
  removeBlock: deviceRemoveBlock,
  pin: true,
};

type Params = Promise<{ view?: string; day?: string }>;

/** The staff calendar on a tablet: only while unlocked; each change needs the PIN. */
export async function DeviceCalendarPanel({ searchParams }: { searchParams: Params }) {
  await connection();
  const session = await loadDeviceSession();
  if (session.status !== 'ready' || !session.unlocked) redirect('/device');
  const params = await searchParams;
  const view: View = params.view === 'week' ? 'week' : 'day';
  const day = isDay(params.day) ? params.day : clubDay(new Date());
  return (
    <IdleLock lock={lockDevice} keepAlive={keepUnlocked}>
      <div className="flex w-full flex-col gap-4">
        <UnlockedBar name={session.unlocked.name} />
        <Link href="/device" className="text-sm underline">
          {bo.device.home}
        </Link>
        <h1 className="text-2xl text-gold">{bo.calendar.title}</h1>
        <CalendarView view={view} day={day} mode={DEVICE_CALENDAR} />
      </div>
    </IdleLock>
  );
}

export default function DeviceCalendarPage({ searchParams }: { searchParams: Params }) {
  return (
    <main className="flex flex-1 flex-col gap-6 p-6">
      <Suspense fallback={null}>
        <DeviceCalendarPanel searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
