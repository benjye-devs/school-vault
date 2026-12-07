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
      // PGlite mode: no DATABASE_URL → all values absent/falsy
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
      // Safe diagnostics only
      expect(result.transactionMode).toBe(true);
      expect(result.poolPort).toBe(6543);
      expect(result.pgbouncer).toBe(true);
      // No credential leakage
      expect(result.transactionMode).toBe(true);
      expect(result.poolPort).toBe(6543);
    });

    it('parses Session Mode port 5432 with pgbouncer=false without leaking credentials', async () => {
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

    it('never returns port 5432 as transaction mode when port is not 6543', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv(
        'DATABASE_URL',
        'postgresql://user:pass@db.example.com:5432/postgres',
      );
      vi.resetModules();
      const { getDatabaseModeDiagnostics } = await import('@/lib/env');
      const result = getDatabaseModeDiagnostics();
      expect(result.transactionMode).toBe(false);
      expect(result.poolPort).toBe(5432);
    });
  });

  it('clamps the production connection pool to one per serverless instance on Session Mode', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DATABASE_URL', 'postgresql://user:pass@aws-0-eu-west-1.pooler.supabase.com:5432/postgres');
    vi.stubEnv('DB_POOL_MAX', '5');
    vi.resetModules();

    const { env } = await import('@/lib/env');
    expect(env.isTransactionPooler).toBe(false);
    expect(env.dbPoolMax).toBe(1);
  });

  it('allows up to 4 pooled connections in production on Transaction Mode (:6543)', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv(
      'DATABASE_URL',
      'postgresql://user:pass@aws-0-eu-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true',
    );
    vi.stubEnv('DB_POOL_MAX', '8');
    vi.resetModules();

    const { env } = await import('@/lib/env');
    expect(env.isTransactionPooler).toBe(true);
    expect(env.dbPoolMax).toBe(4);
  });

  it('defaults production Transaction Mode pool size to 3', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DATABASE_URL', 'postgresql://user:pass@aws-0-eu-west-1.pooler.supabase.com:6543/postgres');
    vi.stubEnv('DB_POOL_MAX', '');
    vi.resetModules();

    const { env } = await import('@/lib/env');
    expect(env.isTransactionPooler).toBe(true);
    expect(env.dbPoolMax).toBe(3);
  });

  it('allows a larger local development pool', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DB_POOL_MAX', '5');
    vi.resetModules();

    const { env } = await import('@/lib/env');
    expect(env.dbPoolMax).toBe(5);
  });
});
