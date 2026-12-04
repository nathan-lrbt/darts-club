import { Suspense } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { UnlockedBar } from '@/components/device/DeviceScreen';
import { IdleLock } from '@/components/device/IdleLock';
import { ScanScreen } from '@/components/scan/ScanScreen';
import { actOnDeviceCard, keepUnlocked, lockDevice, openDeviceCard } from '@/lib/device/actions';
import { loadDeviceSession } from '@/lib/device/session';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.device.scan} · 1205 DART CLUB` };

/** The scan screen on a tablet: only while unlocked; each action needs the PIN. */
export async function DeviceScanPanel() {
  await connection();
  const session = await loadDeviceSession();
  if (session.status !== 'ready' || !session.unlocked) redirect('/device');
  return (
    <IdleLock lock={lockDevice} keepAlive={keepUnlocked}>
      <div className="flex w-full flex-col items-center gap-4">
        <UnlockedBar name={session.unlocked.name} />
        <Link href="/device" className="text-sm underline">
          {bo.device.home}
        </Link>
        <ScanScreen open={openDeviceCard} act={actOnDeviceCard} needsPin />
      </div>
    </IdleLock>
  );
}

export default function DeviceScanPage() {
  return (
    <main className="flex flex-1 flex-col items-center gap-6 p-6">
      <Suspense fallback={null}>
        <DeviceScanPanel />
      </Suspense>
    </main>
  );
}
