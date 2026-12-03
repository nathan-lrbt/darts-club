import { Suspense } from 'react';
import { connection } from 'next/server';
import { CheckinDisplay } from './CheckinDisplay';

export const metadata = { title: 'Check-in · 1205 DART CLUB' };

/**
 * The Supabase address differs between staging and production while the image is
 * the same, so it is read at request time (not inlined at build).
 */
export async function DisplayWithConfig() {
  await connection();
  const config = {
    url: process.env.SUPABASE_URL ?? '',
    publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY ?? '',
  };
  return <CheckinDisplay config={config} />;
}

export default function CheckinDisplayPage() {
  return (
    <Suspense fallback={null}>
      <DisplayWithConfig />
    </Suspense>
  );
}
