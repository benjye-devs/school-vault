/**
 * Authentication service — registration, login, password management.
 *
 * Passwords are hashed with Argon2id and never stored, logged or returned.
 * Registration and login go through trusted database functions so that the
 * "one approved index number, one account" rule is enforced atomically even
 * under concurrent requests.
 */
import type { Actor } from '@/lib/types';
import { withActor, withOwner } from '@/server/db/client';
import { toBoolean, toIsoOrNull } from '@/server/db/values';
import { badRequest, isAppError, tooManyRequests, unauthorized } from '@/server/errors';
import { hashPassword, normaliseIndexNumber, validatePasswordStrength, verifyPassword } from '@/server/auth/password';
import {
  checkRateLimitsReadOnly,
  rateLimitMany,
  type RateLimitCheck,
} from '@/server/rate-limit';
import {
  createSession,
  destroyAllSessions,
  generateSessionToken,
  hashToken,
} from '@/server/auth/session';
import {
  PASSWORD_RESET_TTL_MINUTES,
  sendPasswordResetEmail,
} from '@/server/email/password-reset';
import { logAuth, maskIndexNumber, requestCorrelationId, safeErrorSummary } from '@/server/logging';

export const INDEX_NUMBER_PATTERN = /^[A-Z0-9][A-Z0-9/-]{1,31}$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidIndexNumber(value: string): boolean {
  return INDEX_NUMBER_PATTERN.test(value);
}

export function normaliseEmail(value: string): string {
  return (value ?? '').trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  return EMAIL_PATTERN.test(normaliseEmail(value)) && normaliseEmail(value).length <= 254;
}

interface LoginRecordRow {
  profile_id: string;
  index_number: string;
  display_name: string | null;
  password_hash: string;
  role: Actor['role'];
  account_status: Actor['accountStatus'];
  registration_status: Actor['registrationStatus'];
  rejection_reason: string | null;
  must_change_password: boolean;
}

/* -------------------------------------------------------------------------- */
/* Registration                                                                 */
/* -------------------------------------------------------------------------- */

export interface RegisterInput {
  indexNumber: string;
  password: string;
  confirmPassword: string;
  displayName?: string | null;
  email: string;
  programme?: string | null;
  level?: string | null;
  ip?: string | null;
}
export interface RegisterResult {
  profileId: string;
  registrationStatus: Actor['registrationStatus'];
}

export async function registerStudent(input: RegisterInput): Promise<RegisterResult> {
  const indexNumber = normaliseIndexNumber(input.indexNumber ?? '');
  if (!isValidIndexNumber(indexNumber)) {
    throw badRequest('Enter a valid index number.');
  }

  const displayName = input.displayName?.trim() ?? '';
  if (displayName.length < 2) {
    throw badRequest('Enter your full name.');
  }

  const email = normaliseEmail(input.email ?? '');
  if (!isValidEmail(email)) {
    throw badRequest('Enter a valid e-mail address.');
  }

  const programme = input.programme?.trim() ?? '';
  if (programme.length < 2) {
    throw badRequest('Enter your programme.');
  }
  if (programme.length > 120) {
    throw badRequest('Your programme must be 120 characters or fewer.');
  }

  const level = input.level?.trim() ?? '';
  if (!level) {
    throw badRequest('Enter your level.');
  }
  if (level.length > 40) {
    throw badRequest('Your level must be 40 characters or fewer.');
  }

  if (input.password !== input.confirmPassword) {
    throw badRequest('The two passwords do not match.');
  }
  const strength = validatePasswordStrength(input.password);
  if (strength) throw badRequest(strength);

  const passwordHash = await hashPassword(input.password);

  try {
    const rows = await withActor(
      null,
      async (tx) => {
        const result = await tx.query<{
          profile_id: string;
          registration_status: Actor['registrationStatus'];
        }>(
          'SELECT profile_id, registration_status FROM public.register_student($1, $2, $3, $4, $5, $6)',
          [
            indexNumber,
            passwordHash,
            displayName,
            email,
            programme,
            level,
          ],
        );
        return result.rows;
      },
      { allowAuth: true },
    );
    return {
      profileId: rows[0].profile_id,
      registrationStatus: rows[0].registration_status,
    };
  } catch (error) {
    throw translateRegistrationError(error);
  }
}

function translateRegistrationError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('INDEX_ALREADY_REGISTERED')) {
    return badRequest('That index number has already been used to create an account.');
  }
  if (message.includes('EMAIL_ALREADY_REGISTERED')) {
    return badRequest('An account already exists for that e-mail address.');
  }
  if (message.includes('EMAIL_REQUIRED')) {
    return badRequest('Enter a valid e-mail address.');
  }
  if (message.includes('APPROVAL_REVOKED')) {
    return badRequest('That index number is not currently eligible for registration. Contact your administrator.');
  }
  if (message.includes('registration not permitted')) {
    return unauthorized('Registration is temporarily unavailable.');
  }
  return error instanceof Error ? error : new Error('Registration failed.');
}

/* -------------------------------------------------------------------------- */
/* Login                                                                        */
/* -------------------------------------------------------------------------- */

export interface LoginInput {
  indexNumber: string;
  password: string;
  ip?: string | null;
  userAgent?: string | null;
  rateLimitChecks?: RateLimitCheck[];
}

export interface LoginResult {
  token: string;
  actor: Actor;
}

export async function login(input: LoginInput): Promise<LoginResult> {
  const indexNumber = normaliseIndexNumber(input.indexNumber ?? '');
  const maskedIndex = maskIndexNumber(indexNumber);
  const correlationId = await requestCorrelationId();

  logAuth('login_started', { correlationId, indexNumber: maskedIndex });

  try {
    // Combine read-only rate-limit check and profile lookup into one
    // transaction so legitimate logins avoid extra DB round-trips and never
    // acquire row locks on `rate_limits`.
    const { rows, rateOutcomes } = await withActor(
      null,
      async (tx) => {
        const outcomes = input.rateLimitChecks?.length
          ? await checkRateLimitsReadOnly(input.rateLimitChecks, tx)
          : [];
        if (outcomes.some((o) => !o.allowed)) {
          return { rows: [] as LoginRecordRow[], rateOutcomes: outcomes };
        }
        const result = await tx.query<LoginRecordRow>(
          `SELECT profile_id, index_number, display_name, password_hash, role, account_status,
                  registration_status, rejection_reason, must_change_password
             FROM public.fetch_login_record($1)`,
          [indexNumber],
        );
        return { rows: result.rows, rateOutcomes: outcomes };
      },
      { allowAuth: true },
    );

    const blockedIndex = rateOutcomes.findIndex((o) => !o.allowed);
    if (blockedIndex !== -1) {
      const retryAfter = rateOutcomes[blockedIndex]?.retryAfterSeconds ?? 60;
      const scope = input.rateLimitChecks?.[blockedIndex]?.key.startsWith('login:ip:')
        ? 'address'
        : 'account';
      logAuth('login_rate_limited', {
        correlationId,
        indexNumber: maskedIndex,
        scope,
      });
      throw tooManyRequests(
        'Too many sign-in attempts. Please wait a few minutes and try again.',
        retryAfter,
      );
    }

    const record = rows[0];
    // Always run a hash comparison so that a missing account and a wrong
    // password take a comparable amount of time. Argon2id runs strictly outside
    // any database transaction.
    const storedHash = record?.password_hash ?? '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHR2YWx1ZQ$0000000000000000000000000000000000000000000';
    const passwordOk = await verifyPassword(storedHash, input.password ?? '');

    if (!record || !passwordOk) {
      if (input.rateLimitChecks?.length) {
        await rateLimitMany(input.rateLimitChecks);
      }
      logAuth('login_failed', {
        correlationId,
        indexNumber: maskedIndex,
        reason: 'invalid_credentials',
      });
      throw unauthorized('Incorrect index number or password.');
    }

    if (record.account_status !== 'active') {
      logAuth('login_failed', {
        correlationId,
        indexNumber: maskedIndex,
        reason: 'account_inactive',
      });
      throw unauthorized(
        record.account_status === 'suspended'
          ? 'This account is suspended. Contact your administrator.'
          : 'This account has been disabled. Contact your administrator.',
      );
    }

    const token = await createSession(record.profile_id, {
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
    });

    logAuth('login_succeeded', {
      correlationId,
      indexNumber: maskedIndex,
      role: record.role,
    });

    return {
      token,
      actor: {
        id: record.profile_id,
        indexNumber: record.index_number,
        displayName: record.display_name,
        role: record.role,
        accountStatus: record.account_status,
        registrationStatus: record.registration_status,
        rejectionReason: record.rejection_reason,
        mustChangePassword: toBoolean(record.must_change_password),
      },
    };
  } catch (error) {
    if (!isAppError(error)) {
      logAuth('login_error', {
        correlationId,
        indexNumber: maskedIndex,
        ...safeErrorSummary(error),
      });
    }
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* Profile                                                                      */
/* -------------------------------------------------------------------------- */

function isDuplicateEmailError(error: unknown): boolean {
  const dbError = error as { code?: unknown; constraint?: unknown; message?: unknown };
  if (dbError?.code !== '23505') return false;
  const constraint = typeof dbError.constraint === 'string' ? dbError.constraint : '';
  const message = typeof dbError.message === 'string' ? dbError.message : '';
  return constraint === 'profiles_email_lower_key' || message.includes('profiles_email_lower_key');
}

/**
 * Update the fields an account holder may change for themselves.
 *
 * Display name and e-mail address are self-service; the index number, role,
 * registration status and account status stay under administrator control.
 */
export async function updateOwnProfile(
  actor: Actor,
  input: { displayName: string; email?: string | null },
): Promise<{ displayName: string; email: string | null }> {
  const displayName = (input.displayName ?? '').trim().replace(/\s+/g, ' ');
  if (displayName.length < 2) {
    throw badRequest('Enter your full name.');
  }
  if (displayName.length > 120) {
    throw badRequest('Your name must be 120 characters or fewer.');
  }

  let emailUpdate: string | undefined;
  if (input.email !== undefined && input.email !== null && String(input.email).trim() !== '') {
    const email = normaliseEmail(input.email);
    if (!isValidEmail(email)) throw badRequest('Enter a valid e-mail address.');
    emailUpdate = email;
  }

  let savedEmail = emailUpdate ?? null;
  try {
    await withActor(actor.id, async (tx) => {
      const current = await tx.query<{ email: string | null }>(
        'SELECT email FROM public.profiles WHERE id = $1',
        [actor.id],
      );
      const previousEmail = current.rows[0]?.email ?? null;
      savedEmail = emailUpdate ?? previousEmail;

      await tx.query('UPDATE public.profiles SET display_name = $2, email = $3 WHERE id = $1', [
        actor.id,
        displayName,
        savedEmail,
      ]);
      await tx.query(
        `SELECT public.write_audit('profile.updated', 'profile', $1, $2, $3)`,
        [
          actor.id,
          JSON.stringify({
            from: actor.displayName,
            to: displayName,
            emailFrom: previousEmail,
            emailTo: savedEmail,
          }),
          actor.id,
        ],
      );
    });
  } catch (error) {
    if (isDuplicateEmailError(error)) {
      throw badRequest('That e-mail address is already registered to another account.');
    }
    throw error;
  }

  return { displayName, email: savedEmail };
}

/** Read the current account e-mail for the signed-in profile form. */
export async function getOwnEmail(actor: Actor): Promise<string | null> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ email: string | null }>(
      'SELECT email FROM public.profiles WHERE id = $1',
      [actor.id],
    );
    return result.rows;
  });
  return rows[0]?.email ?? null;
}

/* -------------------------------------------------------------------------- */
/* Passwords                                                                    */
/* -------------------------------------------------------------------------- */

export async function changeOwnPassword(
  actor: Actor,
  currentPassword: string,
  newPassword: string,
  keepSessionToken?: string,
): Promise<void> {
  const strength = validatePasswordStrength(newPassword);
  if (strength) throw badRequest(strength);
  if (currentPassword === newPassword) {
    throw badRequest('Choose a password that is different from your current one.');
  }

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ password_hash: string }>(
      'SELECT password_hash FROM public.profiles WHERE id = $1',
      [actor.id],
    );
    return result.rows;
  });

  const record = rows[0];
  if (!record) throw unauthorized('Your session is no longer valid. Please sign in again.');

  const ok = await verifyPassword(record.password_hash, currentPassword ?? '');
  if (!ok) {
    throw badRequest('Your current password is incorrect.');
  }

  const passwordHash = await hashPassword(newPassword);

  await withActor(actor.id, async (tx) => {
    await tx.query(
      `UPDATE public.profiles
          SET password_hash = $2, password_updated_at = now(), must_change_password = false
        WHERE id = $1`,
      [actor.id, passwordHash],
    );
    await tx.query(
      `SELECT public.write_audit('profile.password_changed', 'profile', $1, '{}'::jsonb, $2)`,
      [actor.id, actor.id],
    );
  });

  // Every other session is invalidated; the current one keeps working.
  if (keepSessionToken) {
    await destroyOtherSessions(actor.id, keepSessionToken);
  } else {
    await destroyAllSessions(actor.id);
  }
}

async function destroyOtherSessions(profileId: string, keepToken: string): Promise<void> {
  const { hashToken } = await import('@/server/auth/session');
  await withOwner(async (tx) => {
    await tx.query('DELETE FROM public.sessions WHERE profile_id = $1 AND token_hash <> $2', [
      profileId,
      hashToken(keepToken),
    ]);
  });
}

/** An administrator sets a temporary password; the user must change it. */
export async function adminSetTemporaryPassword(
  actor: Actor,
  profileId: string,
  temporaryPassword: string,
): Promise<void> {
  if (actor.role !== 'admin') {
    throw unauthorized('Only an administrator can reset another account.');
  }
  const strength = validatePasswordStrength(temporaryPassword);
  if (strength) throw badRequest(strength);

  const passwordHash = await hashPassword(temporaryPassword);

  await withActor(actor.id, async (tx) => {
    const result = await tx.query(
      `UPDATE public.profiles
          SET password_hash = $2, must_change_password = true, password_updated_at = now()
        WHERE id = $1`,
      [profileId, passwordHash],
    );
    if (result.rowCount === 0) {
      throw badRequest('That account could not be found.');
    }
    await tx.query(
      `SELECT public.write_audit('profile.password_reset_by_admin', 'profile', $1, '{}'::jsonb, $2)`,
      [profileId, actor.id],
    );
  });

  await destroyAllSessions(profileId);
}

/* -------------------------------------------------------------------------- */
/* Password recovery                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Raise a password reset request.
 *
 * The response never reveals whether the account exists.
 */
export async function requestPasswordReset(
  indexNumber: string,
  reason?: string | null,
  ip?: string | null,
): Promise<void> {
  const normalised = normaliseIndexNumber(indexNumber ?? '');
  if (!normalised) return;

  await withActor(
    null,
    async (tx) => {
      await tx.query('SELECT public.create_password_reset_request($1, $2, $3)', [
        normalised,
        reason?.trim() || null,
        ip ?? null,
      ]);
    },
    { allowAuth: true },
  );
}

/** Legacy admin-assisted requests keep their original, equally generic answer. */
export const ADMIN_PASSWORD_RESET_REQUEST_MESSAGE =
  'If that index number has an account, a password reset request has been sent to your administrator.';

/** Shown when an address is registered and the provider accepted the message. */
export const PASSWORD_RESET_EMAIL_SENT_MESSAGE =
  `Email found — a one-time reset link has been sent to the address on your account. ` +
  `It expires in ${PASSWORD_RESET_TTL_MINUTES} minutes.`;

/** Shown when no address is registered for the supplied index number. */
export const PASSWORD_RESET_EMAIL_MISSING_MESSAGE =
  'Email not found — there is no e-mail address registered to this index number. ' +
  'Request a reset link from your administrator below.';

/** Shown when delivery fails. The token has already been revoked. */
export const PASSWORD_RESET_DELIVERY_FAILED_MESSAGE =
  'We found your email but could not send the link. Please try again, or request a ' +
  'reset link from your administrator below.';

export type EmailPasswordResetStatus = 'sent' | 'no_email' | 'delivery_failed';

export interface EmailPasswordResetResult {
  status: EmailPasswordResetStatus;
}

/**
 * Issue and e-mail a self-service reset link.
 *
 * The database function looks the account up by index number and returns the
 * registered address only when one exists. The reported status lets the UI
 * offer the administrator-assisted flow to students without an address, while
 * failed deliveries remain distinguishable for retry guidance.
 */
export async function requestEmailPasswordReset(
  indexNumber: string,
  ip?: string | null,
): Promise<EmailPasswordResetResult> {
  const normalised = normaliseIndexNumber(indexNumber ?? '');
  if (!normalised) return { status: 'no_email' };

  const correlationId = await requestCorrelationId();
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MINUTES * 60_000);

  const rows = await withActor(
    null,
    async (tx) => {
      const result = await tx.query<{ request_id: string; email: string }>(
        `SELECT request_id, email
           FROM public.create_email_password_reset($1, $2, $3, $4)`,
        [normalised, hashToken(token), expiresAt.toISOString(), ip ?? null],
      );
      return result.rows;
    },
    { allowAuth: true },
  );

  const target = rows[0];
  if (!target?.email) return { status: 'no_email' };

  try {
    await sendPasswordResetEmail({ to: target.email, token, expiresAt });
    return { status: 'sent' };
  } catch (error) {
    logAuth('password_reset_email_failed', {
      correlationId,
      ...safeErrorSummary(error),
    });
    try {
      await withActor(
        null,
        async (tx) => {
          await tx.query('SELECT public.revoke_email_password_reset($1)', [target.request_id]);
        },
        { allowAuth: true },
      );
    } catch (revokeError) {
      logAuth('password_reset_token_revocation_failed', {
        correlationId,
        ...safeErrorSummary(revokeError),
      });
    }
    return { status: 'delivery_failed' };
  }
}

/** Non-consuming check used by the reset page before it shows the form. */
export async function isPasswordResetTokenValid(token: string): Promise<boolean> {
  if (typeof token !== 'string' || token.length < 10 || token.length > 512) return false;

  const rows = await withActor(
    null,
    async (tx) => {
      const result = await tx.query<{ valid: boolean }>(
        'SELECT public.inspect_email_password_reset($1) AS valid',
        [hashToken(token)],
      );
      return result.rows;
    },
    { allowAuth: true },
  );

  return rows[0]?.valid === true;
}

export async function redeemPasswordReset(token: string, newPassword: string): Promise<void> {
  const strength = validatePasswordStrength(newPassword);
  if (strength) throw badRequest(strength);

  const passwordHash = await hashPassword(newPassword);

  try {
    await withActor(
      null,
      async (tx) => {
        await tx.query('SELECT public.redeem_password_reset($1, $2)', [hashToken(token), passwordHash]);
      },
      { allowAuth: true },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('RESET_TOKEN_EXPIRED')) {
      throw badRequest('That reset link has expired. Please request a new one.');
    }
    if (message.includes('RESET_TOKEN_INVALID')) {
      throw badRequest('That reset link is not valid.');
    }
    throw error;
  }
}

/** Administrator side: issue a one-time reset token for a pending request. */
export async function issueResetToken(
  actor: Actor,
  requestId: string,
  ttlMinutes = 60,
): Promise<string> {
  if (actor.role !== 'admin') {
    throw unauthorized('Only an administrator can issue a reset token.');
  }

  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000).toISOString();

  await withActor(actor.id, async (tx) => {
    const result = await tx.query(
      `UPDATE public.password_reset_requests
          SET token_hash = $2, status = 'issued', expires_at = $3, issued_by = $4
        WHERE id = $1 AND status = 'pending'`,
      [requestId, hashToken(token), expiresAt, actor.id],
    );
    if (result.rowCount === 0) {
      throw badRequest('That reset request is no longer pending.');
    }
    await tx.query(
      `SELECT public.write_audit('password_reset.issued', 'password_reset_request', $1, $2, $3)`,
      [requestId, JSON.stringify({ expiresAt }), actor.id],
    );
  });

  return token;
}

export async function revokeResetRequest(actor: Actor, requestId: string): Promise<void> {
  if (actor.role !== 'admin') {
    throw unauthorized('Only an administrator can revoke a reset request.');
  }
  await withActor(actor.id, async (tx) => {
    await tx.query(
      `UPDATE public.password_reset_requests
          SET status = 'revoked', token_hash = NULL
        WHERE id = $1 AND status IN ('pending','issued')`,
      [requestId],
    );
    await tx.query(
      `SELECT public.write_audit('password_reset.revoked', 'password_reset_request', $1, '{}'::jsonb, $2)`,
      [requestId, actor.id],
    );
  });
}

export interface ResetRequestSummary {
  id: string;
  profileId: string;
  indexNumber: string;
  displayName: string | null;
  status: string;
  reason: string | null;
  requestedAt: string;
  expiresAt: string | null;
  usedAt: string | null;
}

export async function listResetRequests(actor: Actor): Promise<ResetRequestSummary[]> {
  if (actor.role !== 'admin') {
    throw unauthorized('Only an administrator can view reset requests.');
  }
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      id: string;
      profile_id: string;
      index_number: string;
      display_name: string | null;
      status: string;
      reason: string | null;
      requested_at: unknown;
      expires_at: unknown;
      used_at: unknown;
    }>(
      `SELECT r.id, r.profile_id, p.index_number, p.display_name, r.status, r.reason,
              r.requested_at, r.expires_at, r.used_at
         FROM public.password_reset_requests r
         JOIN public.profiles p ON p.id = r.profile_id
        ORDER BY r.requested_at DESC
        LIMIT 200`,
    );
    return result.rows;
  });

  return rows.map((row) => ({
    id: row.id,
    profileId: row.profile_id,
    indexNumber: row.index_number,
    displayName: row.display_name,
    status: row.status,
    reason: row.reason,
    requestedAt: toIsoOrNull(row.requested_at) ?? '',
    expiresAt: toIsoOrNull(row.expires_at),
    usedAt: toIsoOrNull(row.used_at),
  }));
}
