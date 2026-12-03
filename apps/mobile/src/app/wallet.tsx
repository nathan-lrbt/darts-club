import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { WalletScreen } from '@/components/Wallet';
import { rewardsApi } from '@/lib/rewards';

export default function WalletRoute() {
  const router = useRouter();
  const [refreshKey, setRefreshKey] = useState(0);
  useFocusEffect(useCallback(() => setRefreshKey((k) => k + 1), []));
  return (
    <WalletScreen api={rewardsApi} refreshKey={refreshKey} onShowQr={() => router.push('/my-qr')} />
  );
}
