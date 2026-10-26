/**
 * Session management.
 *
 * The session cookie holds a random 256-bit token. Only its SHA-256 hash is
 * stored in the database, so a database leak does not hand out live sessions.
 * The cookie is HTTP-only, SameSite=Lax and Secure in production.
 */
import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { env } from '@/lib/env';
import type { Actor, Role, AccountStatus } from '@/lib/types';
import { withActor, withOwner } from '@/server/db/client';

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
  const store = await cookies();
  return store.get(env.sessionCookieName)?.value ?? null;
}

/** Create a session row for an authenticated principal. */
export async function createSession(
  profileId: string,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<string> {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + env.sessionTtlSeconds * 1000);

  await withActor(profileId, async (tx) => {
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
  });

  return token;
}

/**
 * Invalidate a session. The token hash is the credential, so the row may be
 * removed even when the session has already expired.
 */
export async function destroySession(token: string): Promise<void> {
  const tokenHash = hashToken(token);
  await withOwner(async (tx) => {
    await tx.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
  });
}

/** Invalidate every session of a profile (used after a password reset). */
export async function destroyAllSessions(profileId: string): Promise<void> {
  await withOwner(async (tx) => {
    await tx.query('DELETE FROM sessions WHERE profile_id = $1', [profileId]);
  });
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
}

/** Resolve a raw session token into the acting principal. */
export async function resolveActor(token: string): Promise<Actor | null> {
  const tokenHash = hashToken(token);

  const rows = await withActor(
    null,
    async (tx) => {
      const result = await tx.query<SessionRow>(
        `SELECT profile_id, index_number, display_name, role, account_status,
                registration_status, rejection_reason, must_change_password
           FROM public.resolve_session($1)`,
        [tokenHash],
      );
      return result.rows;
    },
    { allowAuth: true },
  );

  const row = rows[0];
  if (!row) return null;

  return {
    id: row.profile_id,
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
 * The signed-in principal for the current request, or `null`.
 *
 * Memoised per request with React `cache`, so a page that calls it in several
 * components performs a single lookup.
 */
export const getActor = cache(async (): Promise<Actor | null> => {
  const token = await readSessionToken();
  if (!token) return null;
  try {
    return await resolveActor(token);
  } catch {
    return null;
  }
});

/** Keep the session's activity timestamp fresh without writing on every hit. */
export async function touchSession(token: string, profileId: string): Promise<void> {
  await withActor(profileId, async (tx) => {
    await tx.query(
      `UPDATE sessions SET last_used_at = now()
        WHERE token_hash = $1 AND last_used_at < now() - interval '5 minutes'`,
      [hashToken(token)],
    );
  });
}
