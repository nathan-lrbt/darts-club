import { MyQrCode } from '@/components/MyQrCode';
import { fetchPlayerQrToken } from '@/lib/api';

export default function MyQrScreen() {
  return <MyQrCode fetchToken={fetchPlayerQrToken} />;
}
