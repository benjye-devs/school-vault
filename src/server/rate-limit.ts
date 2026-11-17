/**
 * Database-backed rate limiting.
 *
 * The counters live in Postgres so the limits survive restarts and apply
 * across serverless instances. The `upsert` is atomic, so concurrent requests
 * cannot race past the limit.
 */
import { withActor } from '@/server/db/client';

export interface RateLimitOutcome {
  allowed: boolean;
  hits: number;
  limit: number;
  retryAfterSeconds: number;
}

export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitOutcome> {
  const rows = await withActor(null, async (tx) => {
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
      [key, windowSeconds],
    );
    return result.rows;
  });

  const row = rows[0] ?? { hits: 0, blocked_until: null };
  const blocked = row.blocked_until ? new Date(row.blocked_until).getTime() > Date.now() : false;
  const allowed = !blocked && row.hits <= limit;

  return {
    allowed,
    hits: row.hits,
    limit,
    retryAfterSeconds: blocked
      ? Math.max(1, Math.ceil((new Date(row.blocked_until as string).getTime() - Date.now()) / 1000))
      : windowSeconds,
  };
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
} as const;
