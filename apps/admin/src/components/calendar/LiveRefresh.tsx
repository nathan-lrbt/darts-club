'use client';

import { createClient } from '@supabase/supabase-js';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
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
  const [live, setLive] = useState(false);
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
      .subscribe((status) => setLive(status === 'SUBSCRIBED'));
    return () => {
      clearTimeout(timer);
      void client.removeChannel(channel);
    };
  }, [url, publishableKey, router]);
  // Shown only once the signal can arrive, so staff know the view updates itself.
  return live ? <p className="text-xs text-cream/60">● {bo.calendar.live}</p> : null;
}
