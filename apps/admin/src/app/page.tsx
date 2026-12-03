import { redirect } from 'next/navigation';

/** The back-office opens on the scan screen (admin-console "Scan-first player screen"). */
export default function HomePage() {
  redirect('/scan');
}
