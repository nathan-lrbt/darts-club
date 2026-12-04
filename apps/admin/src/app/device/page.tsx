import { Suspense } from 'react';
import { connection } from 'next/server';
import { DeviceScreen } from '@/components/device/DeviceScreen';
import { loadDeviceSession } from '@/lib/device/session';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.device.title} · 1205 DART CLUB` };

/** Rendered per request: the tablet's state comes from the database each time. */
export async function DevicePanel() {
  await connection();
  return <DeviceScreen session={await loadDeviceSession()} />;
}

/** Staff tablet mode: no personal session; the device cookie and PINs instead. */
export default function DevicePage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-6">
      <Suspense fallback={null}>
        <DevicePanel />
      </Suspense>
    </main>
  );
}
