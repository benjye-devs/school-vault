import type { MetadataRoute } from 'next';

/**
 * The web app manifest.
 *
 * Android (and other Chromium browsers) use this to install ClassVault to the
 * home screen. `start_url` points at the signed-in dashboard; an unauthenticated
 * visitor is redirected to the login page by the normal server-side guard.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'ClassVault — class library',
    short_name: 'ClassVault',
    description:
      'Lecture slides, notes, assignments and the class timetable, shared by your course representatives.',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#102B25',
    lang: 'en',
    dir: 'ltr',
    categories: ['education', 'productivity'],
    icons: [
      {
        src: '/icon-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    shortcuts: [
      {
        name: 'Browse materials',
        short_name: 'Materials',
        description: 'Everything shared with the class',
        url: '/materials',
        icons: [{ src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Assignments',
        short_name: 'Assignments',
        description: 'Notices and deadlines for your courses',
        url: '/assignments',
        icons: [{ src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Timetable',
        short_name: 'Timetable',
        description: 'The published class timetable',
        url: '/timetable/published',
        icons: [{ src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
    ],
  };
}
