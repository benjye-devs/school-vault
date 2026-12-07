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
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir } from 'node:fs/promises';
import { env } from '@/lib/env';
import { logDatabase } from '@/server/logging';
import { getDatabaseModeDiagnostics } from '@/lib/env';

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
 * Supabase reports a full session pooler as XX000 / EMAXCONNSESSION. Dropped
 * idle connections and brief network resets are equally safe to retry because
 * no query has run when `pool.connect()` fails.
 */
function isRetryableConnectionError(error: unknown): boolean {
  const candidate = error as { code?: string; message?: string } | null;
  const code = candidate?.code ?? '';
  const message = candidate?.message ?? '';
  return (
    (code === 'XX000' && /max clients reached/i.test(message)) ||
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    /max clients reached|connection terminated unexpectedly|timeout expired/i.test(message)
  );
}

const CONNECT_ATTEMPTS = 5;
const CONNECT_BACKOFF_MS = [100, 250, 500, 1000, 2000] as const;

class PgDb implements Db {
  private pool: import('pg').Pool;

  /**
   * Production runs one pooled connection per instance. Next.js renders a page
   * and prefetches sibling routes concurrently, so several transactions arrive
   * at once. Queue them in JavaScript: the pool's own waiter timeout would
   * otherwise abort dashboard transactions that were merely waiting behind a
   * legitimate query.
   */
  private transactions: Promise<unknown> = Promise.resolve();

  constructor(connectionString: string) {
    const { Pool } = require('pg') as typeof import('pg');
    this.pool = new Pool({
      connectionString,
      max: env.dbPoolMax,
    });
    // Safe diagnostics — never logs DATABASE_URL, hostname, username, password, or query string.
    const mode = getDatabaseModeDiagnostics();
    logDatabase('database_config', {
      transactionMode: mode.transactionMode,
      poolPort: mode.poolPort,
      pgbouncer: mode.pgbouncer,
    });
      // Release Supabase pooler slots quickly between bursts of requests.
      // On Session Mode (max=1), keep idle timeout shorter than the 1.85s
      // connect retry window so waiting serverless instances can claim freed
      // slots instead of timing out with EMAXCONNSESSION.
      idleTimeoutMillis: env.isProduction
        ? (env.isTransactionPooler ? 2_000 : 800)
        : 5_000,
      // With transactions queued when max=1, this only bounds a real handshake.
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
      ssl: connectionString.includes('localhost') || connectionString.includes('127.0.0.1')
        ? undefined
        : { rejectUnauthorized: false },
    });
    this.pool.on('error', (error) => {
      logDatabase('pool_error', safeErrorSummary(error));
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
  private async connect(correlationId?: string): Promise<import('pg').PoolClient> {
    const requestId = correlationId ?? (await requestCorrelationId());
    let lastError: unknown;

    for (let attempt = 1; attempt <= CONNECT_ATTEMPTS; attempt += 1) {
      try {
        return await this.pool.connect();
      } catch (error) {
        lastError = error;
        if (!isRetryableConnectionError(error) || attempt === CONNECT_ATTEMPTS) break;

        logDatabase('connection_retry', {
          correlationId: requestId,
          attempt,
          maxAttempts: CONNECT_ATTEMPTS,
          retryable: true,
          ...safeErrorSummary(error),
        });
        await new Promise((resolve) =>
          setTimeout(resolve, CONNECT_BACKOFF_MS[attempt - 1] ?? 2000),
        );
      }
    }

    logDatabase('connection_failed', {
      correlationId: requestId,
      attempts: CONNECT_ATTEMPTS,
      ...safeErrorSummary(lastError),
    });
    throw lastError;
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    const correlationId = await requestCorrelationId();

    if (env.dbPoolMax > 1) {
      return this.runTransaction(fn, correlationId);
    }

    const operation = this.transactions.then(
      () => this.runTransaction(fn, correlationId),
      () => this.runTransaction(fn, correlationId),
    );
    this.transactions = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  private async runTransaction<T>(
    fn: (tx: Db) => Promise<T>,
    correlationId: string,
  ): Promise<T> {
    const client = await this.connect(correlationId);

    // A pg client cannot execute two queries at once. Several services prepare
    // independent reads with Promise.all; queue them on this transaction so a
    // busy dashboard cannot produce "client is already executing a query"
    // warnings or interleaved RLS setup.
    let queue: Promise<unknown> = Promise.resolve();
    const run = <R>(operation: () => Promise<R>): Promise<R> => {
      const result = queue.then(operation, operation);
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    };

    try {
      await run(() => client.query('BEGIN'));
      const tx: Db = {
        query: async <R = Record<string, unknown>>(sql: string, params: readonly unknown[] = []) => {
          return run(async () => {
            const result = await client.query(sql, params as unknown[]);
            return { rows: result.rows as R[], rowCount: result.rowCount ?? result.rows.length };
          });
        },
        exec: async (sql: string) => {
          await run(() => client.query(sql));
        },
        transaction: async <R>(nested: (inner: Db) => Promise<R>) => nested(tx),
        close: async () => {},
      };
      const value = await fn(tx);
      await run(() => client.query('COMMIT'));
      return value;
    } catch (error) {
      logDatabase('transaction_failed', {
        correlationId,
        ...safeErrorSummary(error),
      });
      try {
        await run(() => client.query('ROLLBACK'));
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
    globalForDb.__classvaultDb = createDb().catch((error) => {
      globalForDb.__classvaultDb = undefined;
      throw error;
    });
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

const actorScopeStorage = new AsyncLocalStorage<{ actorId: string; tx: Db }>();

async function applyActorTransactionContext(
  tx: Db,
  actorId: string | null,
  options: { allowAuth?: boolean },
): Promise<void> {
  await tx.query('SET LOCAL ROLE classvault_app');
  if (options.allowAuth && actorId) {
    await tx.query(
      "SELECT set_config('app.allow_auth', '1', true), set_config('app.user_id', $1, true)",
      [actorId],
    );
  } else if (options.allowAuth) {
    await tx.query("SELECT set_config('app.allow_auth', '1', true)");
  } else if (actorId) {
    await tx.query("SELECT set_config('app.user_id', $1, true)", [actorId]);
  }
}

/**
 * Share a single RLS-scoped transaction across multiple read/service calls in
 * the same request (for example, DashboardPage), avoiding redundant BEGIN /
 * SET LOCAL / COMMIT round-trips.
 */
export async function withActorSession<T>(
  actorId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const existing = actorScopeStorage.getStore();
  if (existing && existing.actorId === actorId) {
    return fn();
  }
  const db = await getDb();
  return db.transaction(async (tx) => {
    await applyActorTransactionContext(tx, actorId, {});
    return actorScopeStorage.run({ actorId, tx }, fn);
  });
}

/**
 * Run a block of queries as a given actor.
 *
 * The transaction switches to the restricted `classvault_app` role and sets the
 * `app.user_id` GUC from a *verified* principal. PostgreSQL then applies the
 * row-level security policies for that principal. The browser has no way to
 * influence either value.
 *
 * Compatible with Supabase Supavisor Transaction Mode (port 6543): all role
 * and GUC settings are transaction-local (`SET LOCAL` / `set_config(..., true)`),
 * and `pg` uses unnamed queries without prepared statement caching across
 * backend connections.
 */
export async function withActor<T>(
  actorId: string | null,
  fn: (tx: Db) => Promise<T>,
  options: { allowAuth?: boolean } = {},
): Promise<T> {
  const scoped = actorScopeStorage.getStore();
  if (scoped) {
    if (actorId !== scoped.actorId || options.allowAuth) {
      throw new Error(
        'Cannot open a nested transaction for a different actor or allowAuth inside withActorSession.',
      );
    }
    return fn(scoped.tx);
  }

  const db = await getDb();
  return db.transaction(async (tx) => {
    await applyActorTransactionContext(tx, actorId, options);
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
