import { vi } from 'vitest';

/**
 * The test environment.
 *
 * - The embedded database runs in memory, so every test file is isolated.
 * - `next/headers` is replaced with a small cookie jar, which lets the tests
 *   exercise the real route handlers — including the session cookie — without
 *   booting a Next.js server.
 */
const { cookieJar, headerJar } = vi.hoisted(() => ({
  cookieJar: new Map<string, string>(),
  headerJar: new Map<string, string>(),
}));

process.env.PGLITE_MEMORY = 'true';
process.env.LOCAL_STORAGE_DIR = '.data/test-storage';
process.env.SESSION_COOKIE_NAME = 'cv_session';

// Structured auth/database logs are captured by the spies in tests that care
// about them; keep the normal test reporter readable.
vi.spyOn(console, 'info').mockImplementation(() => {});

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieJar.has(name) ? { name, value: cookieJar.get(name) as string } : undefined,
    getAll: () => [...cookieJar.entries()].map(([name, value]) => ({ name, value })),
    has: (name: string) => cookieJar.has(name),
    set: (name: string, value: string) => {
      cookieJar.set(name, value);
    },
    delete: (name: string) => {
      cookieJar.delete(name);
    },
  }),
  headers: async () => new Headers([...headerJar.entries()]),
}));

export { cookieJar, headerJar };
