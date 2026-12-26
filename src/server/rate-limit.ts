/**
 * Rate limiting.
 *
 * Uses Upstash Redis when configured (recommended for burst traffic / serverless),
 * so login bursts do not consume Supabase/Postgres connections. Falls back to the
 * Postgres-backed counters when Redis is not configured.
 */
import { Ratelimit } from '@upstash/ratelimit';
import { withActor, type Db } from '@/server/db/client';
import { getRedis } from '@/server/redis';

export interface RateLimitOutcome {
  allowed: boolean;
  hits: number;
  limit: number;
  retryAfterSeconds: number;
}

export interface RateLimitCheck {
  key: string;
  limit: number;
  windowSeconds: number;
}

const limiters = new Map<string, Ratelimit>();

function getLimiter(limit: number, windowSeconds: number): Ratelimit {
  const key = `${limit}:${windowSeconds}`;
  const existing = limiters.get(key);
  if (existing) return existing;
  const redis = getRedis();
  if (!redis) {
    throw new Error('Redis is not configured.');
  }
  const limiter = new Ratelimit({
    redis,
    limiter: Ratelimit.fixedWindow(limit, `${windowSeconds} s`),
    prefix: 'cv:rl',
  });
  limiters.set(key, limiter);
  return limiter;
}

async function rateLimitRedis(check: RateLimitCheck): Promise<RateLimitOutcome> {
  const limiter = getLimiter(check.limit, check.windowSeconds);
  const result = await limiter.limit(check.key);
  const retryAfterSeconds = result.success
    ? check.windowSeconds
    : Math.max(1, Math.ceil((result.reset - Date.now()) / 1000));
  const hits = Math.max(0, check.limit - result.remaining);
  return {
    allowed: result.success,
    hits,
    limit: check.limit,
    retryAfterSeconds,
  };
}

async function rateLimitManyPg(checks: RateLimitCheck[]): Promise<RateLimitOutcome[]> {
  if (checks.length === 0) return [];

  const rows = await withActor(null, async (tx) => {
    const results: Array<{ hits: number; blocked_until: string | null }> = [];
    for (const check of checks) {
      const result = await tx.query<{ hits: number; blocked_until: string | null }>(
        `INSERT INTO rate_limits (key, hits, window_started_at)
         VALUES ($1, 1, now())
         ON CONFLICT (key) DO UPDATE SET
           hits = CASE
             WHEN rate_limits.window_started_at < now() - make_interval(secs => $2::double precision)
               THEN 1
             ELSE rate_limits.hits + 1
           END,
           window_started_at = CASE
             WHEN rate_limits.window_started_at < now() - make_interval(secs => $2::double precision)
               THEN now()
             ELSE rate_limits.window_started_at
           END
         RETURNING hits, blocked_until`,
        [check.key, check.windowSeconds],
      );
      results.push(result.rows[0] ?? { hits: 0, blocked_until: null });
    }
    return results;
  });

  return rows.map((row, index) => {
    const check = checks[index];
    const blocked = row.blocked_until
      ? new Date(row.blocked_until).getTime() > Date.now()
      : false;
    const allowed = !blocked && row.hits <= check.limit;

    return {
      allowed,
      hits: row.hits,
      limit: check.limit,
      retryAfterSeconds: blocked
        ? Math.max(1, Math.ceil((new Date(row.blocked_until as string).getTime() - Date.now()) / 1000))
        : check.windowSeconds,
    };
  });
}

interface RateLimitRow {
  key: string;
  hits: number;
  window_started_at: string | Date;
  blocked_until: string | Date | null;
}

/**
 * Read-only check of the Postgres counters — no mutation, no row locks.
 *
 * Used by the login flow inside the same transaction as the profile lookup,
 * so legitimate logins cost one indexed SELECT and never contend on a
 * shared campus-IP row. (Login deliberately uses these Postgres helpers
 * even when Redis serves other routes: the check must run inside the login
 * transaction, and failed attempts are recorded with `recordRateLimitHits`.)
 */
export async function checkRateLimitsReadOnly(
  checks: RateLimitCheck[],
  tx?: Db,
): Promise<RateLimitOutcome[]> {
  if (checks.length === 0) return [];

  const run = async (db: Db) => {
    const keys = checks.map((c) => c.key);
    const result = await db.query<RateLimitRow>(
      `SELECT key, hits, window_started_at, blocked_until
         FROM rate_limits
        WHERE key = ANY($1::text[])`,
      [keys],
    );
    return result.rows;
  };

  const rows = tx ? await run(tx) : await withActor(null, run);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const nowMs = Date.now();

  return checks.map((check) => {
    const row = byKey.get(check.key);
    if (!row) {
      return { allowed: true, hits: 0, limit: check.limit, retryAfterSeconds: 0 };
    }

    const blockedUntilMs = row.blocked_until ? new Date(row.blocked_until).getTime() : 0;
    if (blockedUntilMs > nowMs) {
      return {
        allowed: false,
        hits: row.hits,
        limit: check.limit,
        retryAfterSeconds: Math.max(1, Math.ceil((blockedUntilMs - nowMs) / 1000)),
      };
    }

    const windowStartMs = new Date(row.window_started_at).getTime();
    const windowEndMs = windowStartMs + check.windowSeconds * 1000;
    const inWindow = windowEndMs > nowMs;
    const effectiveHits = inWindow ? row.hits : 0;
    const allowed = effectiveHits < check.limit;

    return {
      allowed,
      hits: effectiveHits,
      limit: check.limit,
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000)),
    };
  });
}

/**
 * Record failed-attempt hits in the Postgres counters (login failure path
 * only). The upsert is atomic, so concurrent failures cannot race.
 */
export async function recordRateLimitHits(
  checks: RateLimitCheck[],
  tx?: Db,
): Promise<RateLimitOutcome[]> {
  if (checks.length === 0) return [];

  const run = async (db: Db) => {
    const results: RateLimitRow[] = [];
    for (const check of checks) {
      const result = await db.query<RateLimitRow>(
        `INSERT INTO rate_limits (key, hits, window_started_at)
         VALUES ($1, 1, now())
         ON CONFLICT (key) DO UPDATE SET
           hits = CASE
             WHEN rate_limits.window_started_at < now() - make_interval(secs => $2::double precision)
               THEN 1
             ELSE rate_limits.hits + 1
           END,
           window_started_at = CASE
             WHEN rate_limits.window_started_at < now() - make_interval(secs => $2::double precision)
               THEN now()
             ELSE rate_limits.window_started_at
           END
         RETURNING hits, window_started_at, blocked_until`,
        [check.key, check.windowSeconds],
      );
      results.push(
        result.rows[0] ?? { key: check.key, hits: 0, window_started_at: new Date(), blocked_until: null },
      );
    }
    return results;
  };

  const rows = tx ? await run(tx) : await withActor(null, run);
  const nowMs = Date.now();

  return rows.map((row, index) => {
    const check = checks[index];
    const blockedUntilMs = row.blocked_until ? new Date(row.blocked_until).getTime() : 0;
    const blocked = blockedUntilMs > nowMs;
    const allowed = !blocked && row.hits <= check.limit;
    const windowEndMs = new Date(row.window_started_at).getTime() + check.windowSeconds * 1000;

    return {
      allowed,
      hits: row.hits,
      limit: check.limit,
      retryAfterSeconds: blocked
        ? Math.max(1, Math.ceil((blockedUntilMs - nowMs) / 1000))
        : Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000)),
    };
  });
}

/**
 * Check several counters.
 *
 * Login checks account + IP limits together. On Redis this runs in parallel;
 * on Postgres it uses one transaction (important for small session pools).
 */
export async function rateLimitMany(checks: RateLimitCheck[]): Promise<RateLimitOutcome[]> {
  if (checks.length === 0) return [];
  if (getRedis()) {
    try {
      return await Promise.all(checks.map((check) => rateLimitRedis(check)));
    } catch {
      // Fall back to Postgres if Redis is misconfigured/unavailable.
      return rateLimitManyPg(checks);
    }
  }
  return rateLimitManyPg(checks);
}

export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitOutcome> {
  const [outcome] = await rateLimitMany([{ key, limit, windowSeconds }]);
  return outcome;
}

/** Remove stale counters so the table does not grow without bound. */
export async function pruneRateLimits(): Promise<void> {
  if (getRedis()) return;
  await withActor(null, async (tx) => {
    await tx.query(
      `DELETE FROM rate_limits
        WHERE window_started_at < now() - interval '2 days'
          AND (blocked_until IS NULL OR blocked_until < now())`,
    );
  });
}

export const RATE_LIMITS = {
  /**
   * Per account. Deliberately tight: one account must not be brute-forced even
   * if an attacker controls many addresses.
   */
  login: { limit: 10, windowSeconds: 15 * 60 },
  /**
   * Per address. Deliberately generous: an entire class sits behind one campus
   * NAT address, so a low cap here would lock everybody out at once.
   */
  loginIp: { limit: 300, windowSeconds: 15 * 60 },
  /**
   * Also per address. The approved index list is the real gate; limiting new
   * accounts per address only has to stop mass scripts, not classmates sharing
   * the campus connection.
   */
  register: { limit: 300, windowSeconds: 60 * 60 },
  /**
   * Self-service reset requests now send e-mail, so the old 60/hour allowance
   * would let one badly behaved client flood a student's inbox. Still generous
   * enough for a shared campus address.
   */
  resetRequest: { limit: 10, windowSeconds: 60 * 60 },
  resetRedeem: { limit: 60, windowSeconds: 60 * 60 },
  upload: { limit: 30, windowSeconds: 60 * 60 },
  request: { limit: 20, windowSeconds: 60 * 60 },
  question: { limit: 20, windowSeconds: 60 * 60 },
  answer: { limit: 60, windowSeconds: 60 * 60 },
  attendanceCheckIn: { limit: 20, windowSeconds: 15 * 60 },
  aiStudy: { limit: 30, windowSeconds: 60 * 60 },
} as const;
