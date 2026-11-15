/**
 * Database access layer.
 *
 * Two drivers are supported:
 *
 *  - `pg`      — a real Postgres server (Supabase in production).
 *  - `pglite`  — PostgreSQL compiled to WASM, used for local development and
 *                for the automated test-suite. It is the *same* Postgres, so
 *                the same migrations and the same row-level security policies
 *                apply.
 *
 * The application never connects as the table owner when it serves a user
 * request. Every request runs inside a transaction that switches to the
 * `classvault_app` role, which is subject to RLS.
 */
import { mkdir } from 'node:fs/promises';
import { env } from '@/lib/env';

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/* -------------------------------------------------------------------------- */
/* pg driver                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Supabase reports a full pooler as XX000 / EMAXCONNSESSION. It is transient:
 * another instance's connections are released moments later.
 */
function isPoolerExhausted(error: unknown): boolean {
  const candidate = error as { code?: string; message?: string } | null;
  return (
    candidate?.code === 'XX000' &&
    /max clients reached/i.test(candidate.message ?? '')
  );
}

class PgDb implements Db {
  private pool: import('pg').Pool;

  constructor(connectionString: string) {
    const { Pool } = require('pg') as typeof import('pg');
    this.pool = new Pool({
      connectionString,
      max: env.dbPoolMax,
      // Release Supabase pooler slots quickly between bursts of requests.
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 15_000,
      ssl: connectionString.includes('localhost') || connectionString.includes('127.0.0.1')
        ? undefined
        : { rejectUnauthorized: false },
    });
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[] = [],
  ): Promise<QueryResult<T>> {
    const result = await this.pool.query(sql, params as unknown[]);
    return { rows: result.rows as T[], rowCount: result.rowCount ?? result.rows.length };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  /**
   * Acquire a connection, riding out a momentarily full pooler.
   *
   * Nothing has been executed yet at this point, so retrying is safe.
   */
  private async connect(): Promise<import('pg').PoolClient> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.pool.connect();
      } catch (error) {
        lastError = error;
        if (!isPoolerExhausted(error) || attempt === 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    throw lastError;
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    const client = await this.connect();
    try {
      await client.query('BEGIN');
      const tx: Db = {
        query: async <R = Record<string, unknown>>(sql: string, params: readonly unknown[] = []) => {
          const result = await client.query(sql, params as unknown[]);
          return { rows: result.rows as R[], rowCount: result.rowCount ?? result.rows.length };
        },
        exec: async (sql: string) => {
          await client.query(sql);
        },
        transaction: async <R>(nested: (inner: Db) => Promise<R>) => nested(tx),
        close: async () => {},
      };
      const value = await fn(tx);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* the connection is already broken; the pool will discard it */
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/* -------------------------------------------------------------------------- */
/* PGlite driver                                                                */
/* -------------------------------------------------------------------------- */

class PgliteDb implements Db {
  private client: import('@electric-sql/pglite').PGlite;

  constructor(client: import('@electric-sql/pglite').PGlite) {
    this.client = client;
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[] = [],
  ): Promise<QueryResult<T>> {
    const result = await this.client.query(sql, params as unknown[]);
    return { rows: (result.rows ?? []) as T[], rowCount: result.affectedRows ?? result.rows?.length ?? 0 };
  }

  async exec(sql: string): Promise<void> {
    await this.client.exec(sql);
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return this.client.transaction(async (pgliteTx) => {
      const tx: Db = {
        query: async <R = Record<string, unknown>>(sql: string, params: readonly unknown[] = []) => {
          const result = await pgliteTx.query(sql, params as unknown[]);
          return {
            rows: (result.rows ?? []) as R[],
            rowCount: result.affectedRows ?? result.rows?.length ?? 0,
          };
        },
        exec: async (sql: string) => {
          await pgliteTx.exec(sql);
        },
        transaction: async <R>(nested: (inner: Db) => Promise<R>) => nested(tx),
        close: async () => {},
      };
      return fn(tx);
    }) as Promise<T>;
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}

/* -------------------------------------------------------------------------- */
/* Singleton                                                                    */
/* -------------------------------------------------------------------------- */

const globalForDb = globalThis as unknown as { __classvaultDb?: Promise<Db> };

async function createDb(): Promise<Db> {
  if (env.databaseUrl) {
    return new PgDb(env.databaseUrl);
  }
  if (env.isProduction) {
    throw new Error(
      'DATABASE_URL is required in production. Configure Supabase Postgres; embedded PGlite is for development and tests only.',
    );
  }
  const { PGlite } = await import('@electric-sql/pglite');
  if (env.pgliteMemory) {
    return new PgliteDb(await PGlite.create());
  }
  // PGlite creates the directory itself but not its parents.
  await mkdir(env.pgliteDataDir, { recursive: true });
  return new PgliteDb(await PGlite.create({ dataDir: env.pgliteDataDir }));
}

export function getDb(): Promise<Db> {
  if (!globalForDb.__classvaultDb) {
    globalForDb.__classvaultDb = createDb();
  }
  return globalForDb.__classvaultDb;
}

/**
 * Close and forget the current database handle.
 *
 * Used by the test-suite to give every test file a clean, isolated database.
 */
export async function resetDb(): Promise<void> {
  const existing = globalForDb.__classvaultDb;
  globalForDb.__classvaultDb = undefined;
  if (!existing) return;
  try {
    const db = await existing;
    await db.close();
  } catch {
    /* the handle was already unusable */
  }
}

/**
 * Run a block of queries as a given actor.
 *
 * The transaction switches to the restricted `classvault_app` role and sets the
 * `app.user_id` GUC from a *verified* principal. PostgreSQL then applies the
 * row-level security policies for that principal. The browser has no way to
 * influence either value.
 */
export async function withActor<T>(
  actorId: string | null,
  fn: (tx: Db) => Promise<T>,
  options: { allowAuth?: boolean } = {},
): Promise<T> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    await tx.query('SET LOCAL ROLE classvault_app');
    if (options.allowAuth) {
      await tx.query("SELECT set_config('app.allow_auth', '1', true)");
    }
    if (actorId) {
      await tx.query('SELECT set_config($1, $2, true)', ['app.user_id', actorId]);
    }
    return fn(tx);
  });
}

/**
 * Run a block of queries with the raw (owner) connection.
 *
 * Reserved for migrations and the documented administrative provisioning
 * script — never used to serve a user request.
 */
export async function withOwner<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  const db = await getDb();
  return db.transaction(fn);
}
