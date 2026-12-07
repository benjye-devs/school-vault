/**
 * Concurrent login, campus NAT rate-limiting, and actor-session isolation tests.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearDatabase,
  createTestDatabase,
  registerTestStudent,
  signOut,
} from './helpers';
import { cookieJar, headerJar } from './setup';
import { env } from '@/lib/env';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { resolveActor } from '@/server/auth/session';
import { withActor, withActorSession, withOwner } from '@/server/db/client';

const PASSWORD = 'Password123';

function loginRequest(
  indexNumber: string,
  password: string,
  headers: Record<string, string> = {},
): Request {
  return new Request('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ indexNumber, password }),
  });
}

function extractToken(response: Response): string {
  const setCookie = response.headers.get('set-cookie') ?? '';
  const match = setCookie.match(new RegExp(`${env.sessionCookieName}=([^;]+)`));
  if (!match) throw new Error('Missing session cookie');
  return match[1];
}

describe('concurrent login & rate-limit resilience', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
    headerJar.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not lock out campus NAT students on successful logins and sets Retry-After on 429', async () => {
    vi.stubEnv('VERCEL', '1');
    const studentA = await registerTestStudent({ indexNumber: 'CSC/NAT/001', password: PASSWORD });
    const studentB = await registerTestStudent({ indexNumber: 'CSC/NAT/002', password: PASSWORD });

    // 305 valid logins from the same campus NAT IP must all succeed (no 429).
    for (let i = 0; i < 305; i += 1) {
      const idx = i % 2 === 0 ? studentA.indexNumber : studentB.indexNumber;
      const res = await loginRoute(
        loginRequest(idx, PASSWORD, { 'x-vercel-forwarded-for': '41.204.63.10' }),
      );
      expect(res.status).toBe(200);
    }

    // 10 invalid attempts on studentA trigger 429 with Retry-After on the 11th,
    // without blocking studentB on the same campus IP.
    for (let i = 0; i < 10; i += 1) {
      const fail = await loginRoute(
        loginRequest(studentA.indexNumber, 'WrongPass99', {
          'x-vercel-forwarded-for': '41.204.63.10',
        }),
      );
      expect(fail.status).toBe(401);
    }

    const blocked = await loginRoute(
      loginRequest(studentA.indexNumber, PASSWORD, {
        'x-vercel-forwarded-for': '41.204.63.10',
      }),
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);

    const otherStudentOk = await loginRoute(
      loginRequest(studentB.indexNumber, PASSWORD, {
        'x-vercel-forwarded-for': '41.204.63.10',
      }),
    );
    expect(otherStudentOk.status).toBe(200);
  });

  it('does not collapse untrusted proxy requests into one shared unknown IP bucket', async () => {
    // Neither VERCEL=1 nor TRUST_PROXY_HEADERS=true is set.
    const studentA = await registerTestStudent({ indexNumber: 'CSC/UNTRUST/001', password: PASSWORD });
    const studentB = await registerTestStudent({ indexNumber: 'CSC/UNTRUST/002', password: PASSWORD });

    for (let i = 0; i < 10; i += 1) {
      const res = await loginRoute(
        loginRequest(studentA.indexNumber, 'WrongPass99', {
          'x-forwarded-for': '203.0.113.50',
        }),
      );
      expect(res.status).toBe(401);
    }

    const blockedA = await loginRoute(loginRequest(studentA.indexNumber, 'WrongPass99'));
    expect(blockedA.status).toBe(429);

    const okB = await loginRoute(loginRequest(studentB.indexNumber, PASSWORD));
    expect(okB.status).toBe(200);
  });

  it('handles 25 simultaneous mixed valid/invalid logins and preserves independent sessions', async () => {
    const accounts = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        registerTestStudent({
          indexNumber: `CSC/CONC/${String(i + 1).padStart(3, '0')}`,
          password: PASSWORD,
        }),
      ),
    );

    const results = await Promise.all(
      accounts.map(async (acc, i) => {
        const sendInvalid = i % 10 === 0; // 3 invalid, 22 valid
        const res = await loginRoute(
          loginRequest(acc.indexNumber, sendInvalid ? 'WrongPass99' : PASSWORD),
        );
        return {
          status: res.status,
          sendInvalid,
          indexNumber: acc.indexNumber,
          token: res.status === 200 ? extractToken(res) : null,
        };
      }),
    );

    for (const r of results) {
      expect(r.status).toBe(r.sendInvalid ? 401 : 200);
    }

    const validTokens = results.filter((r) => r.token !== null);
    expect(validTokens).toHaveLength(22);
    expect(new Set(validTokens.map((r) => r.token)).size).toBe(22);

    // Every issued session resolves to its exact owner independently.
    const actors = await Promise.all(validTokens.map((r) => resolveActor(r.token!)));
    actors.forEach((actor, idx) => {
      expect(actor?.indexNumber).toBe(validTokens[idx].indexNumber);
    });
  });

  it('shares one transaction in withActorSession while isolating RLS context and rolling back cleanly', async () => {
    const studentA = await registerTestStudent({ indexNumber: 'CSC/SCOPE/001', password: PASSWORD });
    const studentB = await registerTestStudent({ indexNumber: 'CSC/SCOPE/002', password: PASSWORD });

    const seenA = await withActorSession(studentA.id, async () => {
      const [userA1, roleA] = await Promise.all([
        withActor(studentA.id, async (tx) => {
          const r = await tx.query<{ uid: string }>("SELECT current_setting('app.user_id', true) AS uid");
          return r.rows[0].uid;
        }),
        withActor(studentA.id, async (tx) => {
          const r = await tx.query<{ role: string }>('SELECT current_user::text AS role');
          return r.rows[0].role;
        }),
      ]);
      return { userA1, roleA };
    });

    const userB = await withActor(studentB.id, async (tx) => {
      const r = await tx.query<{ uid: string }>("SELECT current_setting('app.user_id', true) AS uid");
      return r.rows[0].uid;
    });

    expect(seenA.userA1).toBe(studentA.id);
    expect(seenA.roleA).toBe('classvault_app');
    expect(userB).toBe(studentB.id);

    // Nested mismatched actor or allowAuth inside withActorSession must fail fast
    // instead of deadlocking or sharing studentA's RLS context.
    await expect(
      withActorSession(studentA.id, async () =>
        withActor(studentB.id, async (tx) => {
          const r = await tx.query<{ uid: string }>("SELECT current_setting('app.user_id', true) AS uid");
          return r.rows[0].uid;
        }),
      ),
    ).rejects.toThrow('Cannot open a nested transaction for a different actor or allowAuth inside withActorSession.');

    await expect(
      withActorSession(studentA.id, async () =>
        withActor(null, async (tx) => tx.query('SELECT 1'), { allowAuth: true }),
      ),
    ).rejects.toThrow('Cannot open a nested transaction for a different actor or allowAuth inside withActorSession.');

    // Concurrent withActorSession scopes for different users must remain isolated.
    const [concurrentA, concurrentB] = await Promise.all([
      withActorSession(studentA.id, () =>
        withActor(studentA.id, async (tx) => {
          const r = await tx.query<{ uid: string }>("SELECT current_setting('app.user_id', true) AS uid");
          return r.rows[0].uid;
        }),
      ),
      withActorSession(studentB.id, () =>
        withActor(studentB.id, async (tx) => {
          const r = await tx.query<{ uid: string }>("SELECT current_setting('app.user_id', true) AS uid");
          return r.rows[0].uid;
        }),
      ),
    ]);
    expect(concurrentA).toBe(studentA.id);
    expect(concurrentB).toBe(studentB.id);

    // Verify rollback on error inside withActorSession leaves no partial state.
    await expect(
      withActorSession(studentA.id, async () => {
        await withActor(studentA.id, async (tx) => {
          await tx.query(
            `INSERT INTO rate_limits (key, hits, window_started_at)
             VALUES ('rollback_test_key', 1, now())`,
          );
        });
        throw new Error('forced_rollback');
      }),
    ).rejects.toThrow('forced_rollback');

    const count = await withOwner(async (tx) => {
      const r = await tx.query<{ c: number }>(
        "SELECT COUNT(*)::int AS c FROM rate_limits WHERE key = 'rollback_test_key'",
      );
      return r.rows[0].c;
    });
    expect(count).toBe(0);
    expect(cookieJar.size).toBe(0);
  });
});
