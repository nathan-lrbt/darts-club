import { useRouter } from 'expo-router';
import { ScanScreen } from '@/components/ScanScreen';
import { checkIn } from '@/lib/api';
import { parseKnownHosts } from '@/lib/scanCodes';

const knownHosts = parseKnownHosts(process.env.EXPO_PUBLIC_KNOWN_LINK_HOSTS);

export default function ScanRoute() {
  const router = useRouter();
  return (
    <ScanScreen
      knownHosts={knownHosts}
      checkIn={checkIn}
      onResource={(code) => router.replace(`/r/${code}`)}
    />
  );
}
