/**
 * Auth stability regressions.
 *
 * These tests exercise the real route handlers and migrations against PGlite.
 * The database client is wrapped only to simulate a transient Supabase pooler
 * failure, a slow request and a failed session revocation.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearDatabase,
  createAccount,
  createTestDatabase,
  registerTestStudent,
  signOut,
} from './helpers';
import { cookieJar, headerJar } from './setup';
import { env } from '@/lib/env';
import { PATCH as adminProfileRoute } from '@/app/api/admin/profiles/[id]/route';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { POST as logoutRoute } from '@/app/api/auth/logout/route';
import { GET as meRoute } from '@/app/api/auth/me/route';
import { hashToken } from '@/server/auth/session';
import { withOwner } from '@/server/db/client';
import { maskIndexNumber, safeErrorSummary } from '@/server/logging';

const PASSWORD = 'password123';
const failureState = vi.hoisted(() => ({ actor: false, owner: false, delayMs: 0 }));

vi.mock('@/server/db/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/server/db/client')>();

  const transientPoolError = () =>
    Object.assign(
      new Error('max clients reached in session mode - max clients are limited to pool_size: 15'),
      { code: 'XX000' },
    );

  const delay = () =>
    failureState.delayMs > 0
      ? new Promise<void>((resolve) => setTimeout(resolve, failureState.delayMs))
      : Promise.resolve();

  return {
    ...actual,
    withActor: (async (...args: Parameters<typeof actual.withActor>) => {
      await delay();
      if (failureState.actor) {
        failureState.actor = false;
        throw transientPoolError();
      }
      return actual.withActor(...args);
    }) as typeof actual.withActor,
    withOwner: (async (...args: Parameters<typeof actual.withOwner>) => {
      if (failureState.owner) {
        failureState.owner = false;
        throw transientPoolError();
      }
      return actual.withOwner(...args);
    }) as typeof actual.withOwner,
  };
});

function jsonRequest(url: string, body: unknown, method = 'POST'): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function sessionToken(response: Response): string {
  const setCookie = response.headers.get('set-cookie') ?? '';
  const match = setCookie.match(new RegExp(`${env.sessionCookieName}=([^;]+)`));
  if (!match) throw new Error('The login response did not set a session cookie.');
  return match[1];
}

async function loginAs(indexNumber: string): Promise<{ token: string; response: Response }> {
  signOut();
  const response = await loginRoute(
    jsonRequest('http://localhost/api/auth/login', { indexNumber, password: PASSWORD }),
  );
  expect(response.status).toBe(200);
  const token = sessionToken(response);
  cookieJar.set(env.sessionCookieName, token);
  return { token, response };
}

describe('auth stability', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
    headerJar.clear();
    failureState.actor = false;
    failureState.owner = false;
    failureState.delayMs = 0;
    vi.mocked(console.info).mockClear();
  });

  afterEach(() => {
    failureState.delayMs = 0;
  });

  it.each([
    ['student', 'CSC/2026/701'],
    ['course_rep', 'REP/2026/701'],
    ['admin', 'ADMIN/701'],
  ] as const)('signs in, stays signed in on refresh and signs out: %s', async (role, indexNumber) => {
    if (role === 'student') {
      await registerTestStudent({ indexNumber, password: PASSWORD });
    } else {
      await createAccount({ indexNumber, password: PASSWORD, role });
    }

    const { token } = await loginAs(indexNumber);

    const me = await meRoute();
    expect(me.status).toBe(200);
    expect((await me.json()).user.role).toBe(role);

    const refresh = await meRoute();
    expect(refresh.status).toBe(200);
    expect((await refresh.json()).user.indexNumber).toBe(indexNumber);

    const out = await logoutRoute();
    expect(out.status).toBe(200);
    expect((await out.json()).sessionRevoked).toBe(true);
    expect(out.headers.get('set-cookie') ?? '').toMatch(/Max-Age=0/i);

    // The mocked cookie jar is not changed by `response.cookies.set`.
    signOut();
    expect((await (await meRoute()).json()).user).toBeNull();
    expect(token).toBeTruthy();
  });

  it('keeps simultaneous logins and multiple tabs independent', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2026/702', password: PASSWORD });
    await registerTestStudent({ indexNumber: 'CSC/2026/703', password: PASSWORD });
    signOut();

    const [first, second] = await Promise.all([
      loginRoute(
        jsonRequest('http://localhost/api/auth/login', {
          indexNumber: 'CSC/2026/702',
          password: PASSWORD,
        }),
      ),
      loginRoute(
        jsonRequest('http://localhost/api/auth/login', {
          indexNumber: 'CSC/2026/703',
          password: PASSWORD,
        }),
      ),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const tokenA = sessionToken(first);
    const tokenB = sessionToken(second);
    expect(tokenA).not.toBe(tokenB);

    for (const [token, expected] of [
      [tokenA, 'CSC/2026/702'],
      [tokenB, 'CSC/2026/703'],
      [tokenA, 'CSC/2026/702'],
    ] as const) {
      cookieJar.set(env.sessionCookieName, token);
      const me = await meRoute();
      expect(me.status).toBe(200);
      expect((await me.json()).user.indexNumber).toBe(expected);
    }
  });

  it('treats an expired session as signed out', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2026/704', password: PASSWORD });
    const { token } = await loginAs('CSC/2026/704');

    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.sessions SET expires_at = now() - interval '1 second'
          WHERE token_hash = $1`,
        [hashToken(token)],
      );
    });

    const me = await meRoute();
    expect(me.status).toBe(200);
    expect((await me.json()).user).toBeNull();
  });

  it('reports a transient validation failure as 503, not as a logged-out user', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2026/705', password: PASSWORD });
    await loginAs('CSC/2026/705');

    failureState.actor = true;
    const outage = await meRoute();
    expect(outage.status).toBe(503);
    expect((await outage.json()).error).toMatch(/verify your session/i);
    expect(outage.headers.get('x-request-id')).toBeTruthy();

    const recovered = await meRoute();
    expect(recovered.status).toBe(200);
    expect((await recovered.json()).user.indexNumber).toBe('CSC/2026/705');
  });

  it('clears the cookie even when session revocation fails', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2026/706', password: PASSWORD });
    await loginAs('CSC/2026/706');

    failureState.owner = true;
    const out = await logoutRoute();
    expect(out.status).toBe(200);
    const payload = await out.json();
    expect(payload.ok).toBe(true);
    expect(payload.sessionRevoked).toBe(false);
    expect(payload.warning).toMatch(/Signed out locally/i);
    expect(out.headers.get('set-cookie') ?? '').toMatch(/Max-Age=0/i);

    signOut();
    expect((await (await meRoute()).json()).user).toBeNull();
  });

  it('limits repeated sign-in attempts without locking the account on the first try', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2026/708', password: PASSWORD });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await loginRoute(
        jsonRequest('http://localhost/api/auth/login', {
          indexNumber: 'CSC/2026/708',
          password: 'definitely-wrong',
        }),
      );
      expect(response.status).toBe(401);
    }

    const blocked = await loginRoute(
      jsonRequest('http://localhost/api/auth/login', {
        indexNumber: 'CSC/2026/708',
        password: 'definitely-wrong',
      }),
    );
    expect(blocked.status).toBe(429);
  });

  it('revokes another user’s sessions when an administrator suspends them', async () => {
    const student = await registerTestStudent({ indexNumber: 'CSC/2026/709', password: PASSWORD });
    await createAccount({ indexNumber: 'ADMIN/709', password: PASSWORD, role: 'admin' });
    const studentSession = await loginAs('CSC/2026/709');
    const adminSession = await loginAs('ADMIN/709');

    cookieJar.set(env.sessionCookieName, adminSession.token);
    const suspended = await adminProfileRoute(
      jsonRequest(
        `http://localhost/api/admin/profiles/${student.id}`,
        { accountStatus: 'suspended' },
        'PATCH',
      ),
      { params: Promise.resolve({ id: student.id }) },
    );
    expect(suspended.status).toBe(200);

    cookieJar.set(env.sessionCookieName, studentSession.token);
    expect((await (await meRoute()).json()).user).toBeNull();

    // Reactivation must not revive a token that was revoked at suspension.
    cookieJar.set(env.sessionCookieName, adminSession.token);
    await adminProfileRoute(
      jsonRequest(
        `http://localhost/api/admin/profiles/${student.id}`,
        { accountStatus: 'active' },
        'PATCH',
      ),
      { params: Promise.resolve({ id: student.id }) },
    );
    cookieJar.set(env.sessionCookieName, studentSession.token);
    expect((await (await meRoute()).json()).user).toBeNull();
  });

  it('handles slow concurrent session checks without losing either session', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2026/710', password: PASSWORD });
    await loginAs('CSC/2026/710');
    failureState.delayMs = 25;

    const [first, second] = await Promise.all([meRoute(), meRoute()]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect((await first.json()).user.indexNumber).toBe('CSC/2026/710');
    expect((await second.json()).user.indexNumber).toBe('CSC/2026/710');
  });

  it('propagates and logs the request correlation ID without secrets', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2026/711', password: PASSWORD });
    headerJar.set('x-vercel-request-id', 'auth-correlation-711');

    const response = await loginRoute(
      jsonRequest('http://localhost/api/auth/login', {
        indexNumber: 'CSC/2026/711',
        password: PASSWORD,
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBe('auth-correlation-711');

    const logs = vi.mocked(console.info).mock.calls.map((call) => String(call[0])).join('\n');
    expect(logs).toContain('auth-correlation-711');
    expect(logs).not.toContain(PASSWORD);
    expect(logs).not.toContain(sessionToken(response));
  });

  it('redacts credentials and connection strings from structured error summaries', () => {
    const summary = safeErrorSummary(
      new Error('password=hunter2 postgresql://user:secret@host/db token=abc123 xkeysib-secret123 AIzaSyDummyKeyValue1234567890'),
    );
    const text = JSON.stringify(summary);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('secret@host');
    expect(text).not.toContain('abc123');
    expect(text).not.toContain('xkeysib-secret123');
    expect(text).not.toContain('AIzaSyDummyKeyValue1234567890');
    expect(maskIndexNumber('CSC/2021/001')).not.toContain('2021/001');
  });

  it('returns 400 for malformed JSON on login (with or without Content-Type)', async () => {
    const withHeader = await loginRoute(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      }),
    );
    expect(withHeader.status).toBe(400);

    const withoutHeader = await loginRoute(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        body: '{invalid-json',
      }),
    );
    expect(withoutHeader.status).toBe(400);
  });
});
