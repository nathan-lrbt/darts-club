import { useLocalSearchParams, useRouter } from 'expo-router';
import { ResourceScreen } from '@/components/ResourceScreen';
import { fetchCheckInStatus, fetchResourceByCode } from '@/lib/api';

// Also opened directly by the phone's camera or an NFC tag (universal link /r/<code>).
export default function ResourceRoute() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const router = useRouter();
  return (
    <ResourceScreen
      code={String(code)}
      fetchResource={fetchResourceByCode}
      fetchStatus={fetchCheckInStatus}
      onScanCheckIn={() => router.push('/scan')}
    />
  );
}
