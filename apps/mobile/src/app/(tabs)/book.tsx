import { useRouter } from 'expo-router';
import { BookingFlow } from '@/components/Booking';
import { bookingsApi } from '@/lib/bookings';

export default function BookScreen() {
  const router = useRouter();
  return <BookingFlow api={bookingsApi} onShowBookings={() => router.push('/my-bookings')} />;
}
