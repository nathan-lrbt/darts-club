import { useState } from 'react';
import { useRouter } from 'expo-router';
import { ScanScreen } from '@/components/ScanScreen';
import { WitnessScreen } from '@/components/WitnessScreen';
import { checkIn } from '@/lib/api';
import { loyaltyApi } from '@/lib/loyalty';
import { parseKnownHosts } from '@/lib/scanCodes';

const knownHosts = parseKnownHosts(process.env.EXPO_PUBLIC_KNOWN_LINK_HOSTS);

export default function ScanRoute() {
  const router = useRouter();
  // Kept in memory only: the short-lived player token never goes into a route URL.
  const [playerToken, setPlayerToken] = useState<string | null>(null);
  if (playerToken) {
    return <WitnessScreen token={playerToken} api={loyaltyApi} onDone={() => router.back()} />;
  }
  return (
    <ScanScreen
      knownHosts={knownHosts}
      checkIn={checkIn}
      onResource={(code) => router.replace(`/r/${code}`)}
      onPlayer={setPlayerToken}
    />
  );
}
