'use client';

import { createClient } from '@supabase/supabase-js';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { bo } from '@/lib/text';

/** Waits this long after a change before reloading, so a burst reloads once. */
export const REFRESH_DELAY_MS = 500;

/**
 * Reloads the calendar when the database signals a change. The signal carries no
 * data and the browser holds no session token: the reload goes through the server,
 * with the staff session in HttpOnly cookies (see the bookings migration).
 */
export function LiveRefresh({ url, publishableKey }: { url: string; publishableKey: string }) {
  const router = useRouter();
  useEffect(() => {
    const client = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = client
      .channel('calendar')
      .on('broadcast', { event: 'changed' }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => router.refresh(), REFRESH_DELAY_MS);
      })
      .subscribe();
    return () => {
      clearTimeout(timer);
      void client.removeChannel(channel);
    };
  }, [url, publishableKey, router]);
  return <p className="text-xs text-cream/60">● {bo.calendar.live}</p>;
}
