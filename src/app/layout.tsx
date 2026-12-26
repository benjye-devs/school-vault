import type { Metadata, Viewport } from 'next';
import { ServiceWorkerRegistrar } from '@/components/service-worker-registrar';
// Self-hosted variable Inter (100–900): the build and runtime never depend
// on fetching fonts from Google at build time.
import '@fontsource-variable/inter';
import '@fontsource-variable/fraunces';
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
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: '#102B25',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh antialiased">
        {/* Set the theme class before first paint to avoid a flash. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var t=localStorage.getItem('cv-theme');if(t==='dark'||((!t||t==='system')&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.classList.add('dark')}}catch(e){}",
          }}
        />
        {children}
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
