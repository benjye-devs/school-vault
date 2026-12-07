/**
 * Database-backed rate limiting.
 *
 * The counters live in Postgres so the limits survive restarts and apply
 * across serverless instances. The `upsert` is atomic, so concurrent requests
 * cannot race past the limit.
 */
import { type Db, withActor } from '@/server/db/client';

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

interface RateLimitRow {
  key: string;
  hits: number;
  window_started_at: string | Date;
  blocked_until: string | Date | null;
}

/**
 * Read-only check of rate-limit counters without mutating or locking rows.
 *
 * Used before authentication so legitimate logins never contend on a shared
 * campus IP row or consume the failed-login threshold.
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
      return {
        allowed: true,
        hits: 0,
        limit: check.limit,
        retryAfterSeconds: 0,
      };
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
 * Check and increment several counters in one transaction.
 *
 * Login only calls this when credentials are invalid, so successful logins
 * never contend on a shared IP row or lock out a campus NAT address.
 */
export async function rateLimitMany(
  checks: RateLimitCheck[],
  tx?: Db,
): Promise<RateLimitOutcome[]> {
  if (checks.length === 0) return [];

  const run = async (db: Db) => {
    const results: Array<{
      hits: number;
      window_started_at: string | Date;
      blocked_until: string | Date | null;
    }> = [];
    for (const check of checks) {
      const result = await db.query<{
        hits: number;
        window_started_at: string | Date;
        blocked_until: string | Date | null;
      }>(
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
        result.rows[0] ?? { hits: 0, window_started_at: new Date(), blocked_until: null },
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
