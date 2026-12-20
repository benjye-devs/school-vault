/**
 * Session management.
 *
 * The session cookie holds a random 256-bit token. Only its SHA-256 hash is
 * stored in the database, so a database leak does not hand out live sessions.
 * The cookie is HTTP-only, SameSite=Lax and Secure in production.
 *
 * A database failure while validating a session is never treated as an
 * anonymous user. It raises a 503 so pages show a retry error instead of
 * redirecting a signed-in user to the login page.
 */
import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { unstable_rethrow } from 'next/navigation';
import type { NextResponse } from 'next/server';
import { cache } from 'react';
import { env } from '@/lib/env';
import type { Actor, Role, AccountStatus } from '@/lib/types';
import { withActor, withOwner } from '@/server/db/client';
import { serviceUnavailable } from '@/server/errors';
import { logAuth, requestCorrelationId, safeErrorSummary } from '@/server/logging';

export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.isProduction,
  path: '/',
  maxAge: env.sessionTtlSeconds,
} as const;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export async function readSessionToken(): Promise<string | null> {
  try {
    const store = await cookies();
    return store.get(env.sessionCookieName)?.value ?? null;
  } catch (error) {
    // During `next build`, `cookies()` throws a framework control-flow error to
    // mark the route as dynamic. Rethrow it so prerendering bails out normally
    // instead of turning a build-time signal into a 503.
    unstable_rethrow(error);
    logAuth('cookie_read_failed', {
      correlationId: await requestCorrelationId(),
      cookieName: env.sessionCookieName,
      ...safeErrorSummary(error),
    });
    throw serviceUnavailable('We could not read your session right now. Please try again.');
  }
}

/** Use identical cookie attributes when issuing and clearing a session. */
export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(env.sessionCookieName, '', {
    ...SESSION_COOKIE_OPTIONS,
    maxAge: 0,
  });
}

/** Create a session row for an authenticated principal. */
export async function createSession(
  profileId: string,
  meta: { ip?: string | null; userAgent?: string | null; schoolId?: string | null } = {},
): Promise<string> {
  const correlationId = await requestCorrelationId();
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + env.sessionTtlSeconds * 1000);

  try {
    await withActor(
      profileId,
      async (tx) => {
        await tx.query(
          `INSERT INTO sessions (token_hash, profile_id, expires_at, user_agent, ip_address)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            hashToken(token),
            profileId,
            expiresAt.toISOString(),
            meta.userAgent ? meta.userAgent.slice(0, 200) : null,
            meta.ip ? meta.ip.slice(0, 64) : null,
          ],
        );
      },
      { schoolId: meta.schoolId ?? null },
    );
  } catch (error) {
    logAuth('session_creation_failed', {
      correlationId,
      profileId,
      ...safeErrorSummary(error),
    });
    throw error;
  }

  logAuth('session_created', {
    correlationId,
    profileId,
    expiresAt: expiresAt.toISOString(),
  });

  return token;
}

/**
 * Invalidate a session. The token hash is the credential, so the row may be
 * removed even when the session has already expired.
 */
export async function destroySession(token: string): Promise<void> {
  const correlationId = await requestCorrelationId();
  const tokenHash = hashToken(token);
  try {
    await withOwner(async (tx) => {
      await tx.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
    });
    logAuth('session_revoked', { correlationId });
  } catch (error) {
    logAuth('session_revocation_failed', {
      correlationId,
      ...safeErrorSummary(error),
    });
    throw error;
  }
}

/** Invalidate every session of a profile (used after a password reset). */
export async function destroyAllSessions(profileId: string): Promise<void> {
  const correlationId = await requestCorrelationId();
  await withOwner(async (tx) => {
    await tx.query('DELETE FROM sessions WHERE profile_id = $1', [profileId]);
  });
  logAuth('all_sessions_revoked', { correlationId, profileId });
}

interface SessionRow {
  profile_id: string;
  index_number: string;
  display_name: string | null;
  role: Role;
  account_status: AccountStatus;
  registration_status: Actor['registrationStatus'];
  rejection_reason: string | null;
  must_change_password: boolean;
  school_id: string;
  school_name: string;
  school_short_name: string | null;
  school_abbreviation: string | null;
  school_logo_path: string | null;
}

/** Resolve a raw session token into the acting principal. */
export async function resolveActor(token: string): Promise<Actor | null> {
  const correlationId = await requestCorrelationId();
  const tokenHash = hashToken(token);

  let rows: SessionRow[];
  try {
    rows = await withActor(
      null,
      async (tx) => {
        const result = await tx.query<SessionRow>(
          `SELECT profile_id, index_number, display_name, role, account_status,
                  registration_status, rejection_reason, must_change_password,
                  school_id, school_name, school_short_name, school_abbreviation, school_logo_path
             FROM public.resolve_session($1)`,
          [tokenHash],
        );
        return result.rows;
      },
      { allowAuth: true },
    );
  } catch (error) {
    logAuth('session_validation_error', {
      correlationId,
      ...safeErrorSummary(error),
    });
    throw serviceUnavailable('We could not verify your session right now. Please try again.');
  }

  const row = rows[0];
  if (!row) {
    logAuth('session_invalid', {
      correlationId,
      reason: 'missing_expired_or_inactive',
    });
    return null;
  }

  return {
    id: row.profile_id,
    schoolId: row.school_id,
    school: {
      id: row.school_id,
      name: row.school_name,
      shortName: row.school_short_name,
      abbreviation: row.school_abbreviation,
      logoPath: row.school_logo_path,
    },
    indexNumber: row.index_number,
    displayName: row.display_name,
    role: row.role,
    accountStatus: row.account_status,
    registrationStatus: row.registration_status,
    rejectionReason: row.rejection_reason,
    mustChangePassword: row.must_change_password,
  };
}

/**
 * The signed-in principal for the current request, or `null` only when the
 * cookie is absent or the session is genuinely invalid.
 *
 * Memoised per request with React `cache`, so a page that calls it in several
 * components performs a single lookup.
 */
export const getActor = cache(async (): Promise<Actor | null> => {
  const token = await readSessionToken();
  if (!token) return null;
  return resolveActor(token);
});

/** Keep the session's activity timestamp fresh without writing on every hit. */
export async function touchSession(token: string, profileId: string): Promise<void> {
  // `sessions` has no UPDATE policy for `classvault_app`, so activity updates
  // use the same owner path as the other session-maintenance helpers.
  await withOwner(async (tx) => {
    await tx.query(
      `UPDATE sessions SET last_used_at = now()
        WHERE token_hash = $1 AND profile_id = $2
          AND last_used_at < now() - interval '5 minutes'`,
      [hashToken(token), profileId],
    );
  });
}
