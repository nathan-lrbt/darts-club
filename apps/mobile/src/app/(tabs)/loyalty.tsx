import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { LoyaltyScreen } from '@/components/LoyaltyScreen';
import { loyaltyApi } from '@/lib/loyalty';
import { useAuth } from '@/lib/session';

export default function LoyaltyRoute() {
  const router = useRouter();
  const { userId } = useAuth();
  // Reload each time the tab comes into view (progress may have changed elsewhere).
  const [refreshKey, setRefreshKey] = useState(0);
  useFocusEffect(useCallback(() => setRefreshKey((k) => k + 1), []));
  return (
    <LoyaltyScreen
      api={loyaltyApi}
      userId={userId}
      refreshKey={refreshKey}
      onShowQr={() => router.push('/my-qr')}
      onOpenWallet={() => router.push('/wallet')}
    />
  );
}
