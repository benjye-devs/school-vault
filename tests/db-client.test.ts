import { afterEach, describe, expect, it, vi } from 'vitest';

describe('database configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('requires DATABASE_URL in production instead of falling back to PGlite', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DATABASE_URL', '');
    vi.resetModules();

    const { getDb } = await import('@/server/db/client');
    await expect(getDb()).rejects.toThrow('DATABASE_URL is required in production');
  });

  it('clamps the production connection pool to one per serverless instance', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DB_POOL_MAX', '5');
    vi.resetModules();

    const { env } = await import('@/lib/env');
    expect(env.dbPoolMax).toBe(1);
  });

  it('allows a larger local development pool', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DB_POOL_MAX', '5');
    vi.resetModules();

    const { env } = await import('@/lib/env');
    expect(env.dbPoolMax).toBe(5);
  });
});
