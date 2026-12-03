import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '1205 DART CLUB · Back-office',
  description: 'Back-office for 1205 DART CLUB staff and admins',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="fr" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-ink text-cream">{children}</body>
    </html>
  );
}
