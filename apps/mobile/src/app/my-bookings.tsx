import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { MyBookingsScreen } from '@/components/Booking';
import { bookingsApi } from '@/lib/bookings';

export default function MyBookingsRoute() {
  const [refreshKey, setRefreshKey] = useState(0);
  useFocusEffect(useCallback(() => setRefreshKey((k) => k + 1), []));
  return <MyBookingsScreen api={bookingsApi} refreshKey={refreshKey} />;
}
