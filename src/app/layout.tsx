import type { Metadata, Viewport } from 'next';
import { ServiceWorkerRegistrar } from '@/components/service-worker-registrar';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'ClassVault',
    template: '%s · ClassVault',
  },
  description:
    'ClassVault is a virtual class library where course representatives share lecture slides and notes with students, moderated by administrators.',
  applicationName: 'ClassVault',
  robots: { index: false, follow: false },
  appleWebApp: {
    capable: true,
    title: 'ClassVault',
    statusBarStyle: 'default',
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light',
  themeColor: '#102B25',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh antialiased">
        {children}
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
