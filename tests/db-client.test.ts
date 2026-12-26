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

  describe('getDatabaseModeDiagnostics', () => {
    it('returns safe diagnostics without exposing the connection string', async () => {
      vi.resetModules();
      const { getDatabaseModeDiagnostics } = await import('@/lib/env');
      const result = getDatabaseModeDiagnostics();
      expect(result.transactionMode).toBe(false);
      expect(result.poolPort).toBeUndefined();
      expect(result.pgbouncer).toBeUndefined();
    });

    it('parses Transaction Mode port 6543 with pgbouncer=true without leaking credentials', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv(
        'DATABASE_URL',
        'postgresql://user:pass@aws-0-eu-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true',
      );
      vi.resetModules();
      const { getDatabaseModeDiagnostics } = await import('@/lib/env');
      const result = getDatabaseModeDiagnostics();
      expect(result.transactionMode).toBe(true);
      expect(result.poolPort).toBe(6543);
      expect(result.pgbouncer).toBe(true);
    });

    it('parses Session Mode port 5432 without leaking credentials', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv(
        'DATABASE_URL',
        'postgresql://user:pass@aws-0-eu-west-1.pooler.supabase.com:5432/postgres',
      );
      vi.resetModules();
      const { getDatabaseModeDiagnostics } = await import('@/lib/env');
      const result = getDatabaseModeDiagnostics();
      expect(result.transactionMode).toBe(false);
      expect(result.poolPort).toBe(5432);
      expect(result.pgbouncer).toBeUndefined();
    });

    it('returns safe defaults when DATABASE_URL is empty string', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('DATABASE_URL', '');
      vi.resetModules();
      const { getDatabaseModeDiagnostics } = await import('@/lib/env');
      const result = getDatabaseModeDiagnostics();
      expect(result.transactionMode).toBe(false);
      expect(result.poolPort).toBeUndefined();
      expect(result.pgbouncer).toBeUndefined();
    });
  });

  describe('poolMaxForMode', () => {
    it('clamps Session Mode production to 1 and Transaction Mode to 12', async () => {
      const { poolMaxForMode } = await import('@/lib/env');
      expect(poolMaxForMode({ isProduction: true, transactionPooler: false, configured: 8 })).toBe(1);
      expect(poolMaxForMode({ isProduction: true, transactionPooler: true, configured: 20 })).toBe(12);
      expect(poolMaxForMode({ isProduction: true, transactionPooler: true, configured: 5 })).toBe(5);
      expect(poolMaxForMode({ isProduction: false, transactionPooler: false, configured: 9 })).toBe(9);
    });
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
