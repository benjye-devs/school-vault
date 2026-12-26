import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Native, WASM, and heavy parser dependencies must not be bundled by the server compiler.
  serverExternalPackages: [
    '@electric-sql/pglite',
    'pg',
    '@node-rs/argon2',
    'pdf-parse',
    'pdfjs-dist',
    // pdfjs requires canvas by a computed package name the tracer cannot
    // see; externalise it and force-trace its files below.
    '@napi-rs/canvas',
    'tesseract.js',
    'tesseract.js-core',
    // unzipper (via exceljs) lazily requires the AWS SDK in an S3 helper
    // that ExcelJS never calls; externalising keeps it out of the bundle.
    'unzipper',
  ],
  outputFileTracingIncludes: {
    '/api/my-timetable/extract': [
      './node_modules/tesseract.js/src/worker-script/node/**/*',
      './node_modules/tesseract.js/dist/**/*',
      './node_modules/tesseract.js-core/**/*',
      './node_modules/@napi-rs/canvas/**/*',
      './node_modules/@napi-rs/canvas-linux-x64-gnu/**/*',
      './node_modules/@napi-rs/canvas-linux-x64-musl/**/*',
    ],
    '/api/materials/**': [
      './node_modules/@napi-rs/canvas/**/*',
      './node_modules/@napi-rs/canvas-linux-x64-gnu/**/*',
      './node_modules/@napi-rs/canvas-linux-x64-musl/**/*',
    ],
    '/api/ai-study/**': [
      './node_modules/@napi-rs/canvas/**/*',
      './node_modules/@napi-rs/canvas-linux-x64-gnu/**/*',
      './node_modules/@napi-rs/canvas-linux-x64-musl/**/*',
    ],
  },
  poweredByHeader: false,
  experimental: {
    // Uploads are handled by route handlers, not by the Server Action body limit.
    serverActions: {
      bodySizeLimit: '2mb',
    },
    // Keep security upgrade reminders enabled for this app.
    agentUpgrade: 'security',
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
        ],
      },
      {
        // Auth responses are user-specific and must never be cached by a
        // browser or an intermediary proxy.
        source: '/api/auth/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' },
        ],
      },
      {
        // The reset token lives in this URL. Never let a proxy or browser
        // cache the page that displays it.
        source: '/reset-password',
        headers: [{ key: 'Cache-Control', value: 'no-store' }],
      },
      {
        // The worker is fetched on every visit so an update is picked up as
        // soon as it is deployed. The scope must allow it to control the app.
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/offline.html',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' }],
      },
    ];
  },
};

export default nextConfig;
