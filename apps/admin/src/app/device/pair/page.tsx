import { Suspense } from 'react';
import { connection } from 'next/server';
import { PairDevice } from '@/components/device/PairDevice';
import { pairDevice } from '@/lib/device/actions';
import { bo } from '@/lib/text';

export const metadata = { title: `${bo.device.title} · 1205 DART CLUB` };

/** Rendered per request, so its scripts carry the CSP nonce. */
export async function PairPanel() {
  await connection();
  return <PairDevice action={pairDevice} />;
}

/** Opened on the tablet from the admin's pairing link (/device/pair#code=…). */
export default function PairPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-6">
      <Suspense fallback={null}>
        <PairPanel />
      </Suspense>
    </main>
  );
}
