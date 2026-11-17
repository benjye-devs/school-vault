/**
 * Self-service, e-mailed password recovery.
 *
 * Brevo is stubbed at the `fetch` boundary, so these tests exercise the real
 * route handlers, database functions, token hashing and mail body without
 * contacting a provider.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearDatabase,
  createTestDatabase,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import { withOwner } from '@/server/db/client';
import { hashToken } from '@/server/auth/session';
import {
  isPasswordResetTokenValid,
  PASSWORD_RESET_REQUEST_MESSAGE,
} from '@/server/services/auth';
import { POST as forgotRoute } from '@/app/api/auth/password/forgot/route';
import { POST as resetRoute } from '@/app/api/auth/password/reset/route';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { GET as meRoute } from '@/app/api/auth/me/route';

const OLD_PASSWORD = 'oldpassword9';
const NEW_PASSWORD = 'brandnewpass9';
const APP_URL = 'https://classvault.test';
const SENDER = 'no-reply@classvault.test';
const API_KEY = 'brevo_test_key';
const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

interface ResetRow {
  id: string;
  profile_id: string;
  token_hash: string | null;
  status: string;
  expires_at: string | Date | null;
  ip_address: string | null;
}

interface SentEmail {
  sender: { email: string; name?: string };
  to: { email: string }[];
  subject: string;
  htmlContent: string;
  textContent: string;
  tags: string[];
  replyTo?: { email: string; name?: string };
}

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function sentEmail(callIndex: number): SentEmail {
  const call = fetchMock.mock.calls[callIndex];
  const init = call?.[1] as RequestInit | undefined;
  return JSON.parse(String(init?.body ?? '{}')) as SentEmail;
}

function tokenFrom(email: SentEmail): string {
  const match = email.textContent.match(/reset-password\?token=([A-Za-z0-9_-]+)/);
  if (!match) throw new Error('No reset token found in the e-mail.');
  return match[1];
}

async function resetRows(): Promise<ResetRow[]> {
  return withOwner(async (tx) => {
    const result = await tx.query<ResetRow>(
      `SELECT id, profile_id, token_hash, status, expires_at, ip_address
         FROM public.password_reset_requests`,
    );
    return result.rows;
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

async function issueResetEmail(
  indexNumber: string,
  emailAddress: string,
): Promise<{ token: string; profileId: string }> {
  const student = await registerTestStudent({
    indexNumber,
    email: emailAddress,
    password: OLD_PASSWORD,
    displayName: 'Reset Student',
  });
  const response = await forgotRoute(
    jsonRequest('http://localhost/api/auth/password/forgot', { indexNumber }),
  );
  expect(response.status).toBe(200);
  return { token: tokenFrom(sentEmail(fetchMock.mock.calls.length - 1)), profileId: student.id };
}

describe('e-mailed password recovery', () => {
  beforeAll(async () => {
    process.env.APP_URL = APP_URL;
    process.env.BREVO_API_KEY = API_KEY;
    process.env.PASSWORD_RESET_FROM = SENDER;
    delete process.env.PASSWORD_RESET_REPLY_TO;
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
    fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ messageId: 'brevo_test_message' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('emails a hashed, 30-minute, single-use link to the registered address', async () => {
    const emailAddress = 'reset.student@example.test';
    const indexNumber = 'CSC/2021/030';
    const student = await registerTestStudent({
      indexNumber,
      email: emailAddress,
      password: OLD_PASSWORD,
      displayName: 'Reset Student',
    });
    const before = Date.now();

    const response = await forgotRoute(
      jsonRequest('http://localhost/api/auth/password/forgot', { indexNumber }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, message: PASSWORD_RESET_REQUEST_MESSAGE });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(BREVO_ENDPOINT);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      'api-key': API_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    });

    const message = sentEmail(0);
    expect(message.sender).toEqual({ email: SENDER, name: 'ClassVault' });
    expect(message.to).toEqual([{ email: emailAddress }]);
    expect(message.subject).toMatch(/reset your classvault password/i);
    expect(message.tags).toEqual(['password_reset']);
    expect(message.replyTo).toBeUndefined();

    const token = tokenFrom(message);
    const expectedLink = `${APP_URL}/reset-password?token=${token}`;
    expect(message.htmlContent).toContain(expectedLink);
    expect(message.textContent).toContain(expectedLink);
    expect(message.textContent).toContain('expires in 30 minutes');
    expect(message.textContent).toContain('can only be used once');
    expect(message.textContent).toMatch(/did not request/i);

    // No password, index number or personal name is disclosed in the e-mail.
    for (const content of [message.htmlContent, message.textContent]) {
      expect(content).not.toContain(OLD_PASSWORD);
      expect(content).not.toContain(indexNumber);
      expect(content).not.toContain('Reset Student');
    }

    const rows = await resetRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].profile_id).toBe(student.id);
    expect(rows[0].status).toBe('issued');
    expect(rows[0].token_hash).toBe(hashToken(token));
    expect(rows[0].token_hash).not.toBe(token);

    const expiresAt = new Date(rows[0].expires_at as string | Date).getTime();
    expect(expiresAt - before).toBeGreaterThan(29 * 60 * 1000);
    expect(expiresAt - before).toBeLessThan(31 * 60 * 1000);
    expect(await isPasswordResetTokenValid(token)).toBe(true);
  });

  it('answers an unknown index number identically and sends no e-mail', async () => {
    const unknown = await forgotRoute(
      jsonRequest('http://localhost/api/auth/password/forgot', { indexNumber: 'CSC/2021/999' }),
    );
    const knownStudent = await registerTestStudent({
      indexNumber: 'CSC/2021/031',
      email: 'known@example.test',
      password: OLD_PASSWORD,
    });
    const known = await forgotRoute(
      jsonRequest('http://localhost/api/auth/password/forgot', { indexNumber: 'CSC/2021/031' }),
    );

    expect(unknown.status).toBe(known.status);
    expect(await unknown.json()).toEqual(await known.json());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentEmail(0).to).toEqual([{ email: 'known@example.test' }]);

    const rows = await resetRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].profile_id).toBe(knownStudent.id);
  });

  it('does not leave an active token behind when e-mail delivery fails', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }));
    await registerTestStudent({
      indexNumber: 'CSC/2021/032',
      email: 'undeliverable@example.test',
      password: OLD_PASSWORD,
    });

    const response = await forgotRoute(
      jsonRequest('http://localhost/api/auth/password/forgot', { indexNumber: 'CSC/2021/032' }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, message: PASSWORD_RESET_REQUEST_MESSAGE });

    const rows = await resetRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('revoked');
    expect(rows[0].token_hash).toBeNull();
  });

  it('rejects an expired reset token', async () => {
    const { token } = await issueResetEmail('CSC/2021/033', 'expired@example.test');
    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.password_reset_requests
            SET expires_at = now() - interval '1 minute'`,
      );
    });

    expect(await isPasswordResetTokenValid(token)).toBe(false);

    const response = await resetRoute(
      jsonRequest('http://localhost/api/auth/password/reset', {
        token,
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
      }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/expired/i);

    const oldLogin = await loginRoute(
      jsonRequest('http://localhost/api/auth/login', {
        indexNumber: 'CSC/2021/033',
        password: OLD_PASSWORD,
      }),
    );
    expect(oldLogin.status).toBe(200);
  });

  it('rejects a reset token that was already used', async () => {
    const { token } = await issueResetEmail('CSC/2021/034', 'reuse@example.test');

    const first = await resetRoute(
      jsonRequest('http://localhost/api/auth/password/reset', {
        token,
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
      }),
    );
    expect(first.status).toBe(200);
    expect(await isPasswordResetTokenValid(token)).toBe(false);

    const second = await resetRoute(
      jsonRequest('http://localhost/api/auth/password/reset', {
        token,
        newPassword: 'anotherpass9',
        confirmPassword: 'anotherpass9',
      }),
    );
    expect(second.status).toBe(400);
    expect((await second.json()).error).toMatch(/not valid|expired/i);
  });

  it('rejects mismatched passwords without consuming the token', async () => {
    const { token } = await issueResetEmail('CSC/2021/035', 'mismatch@example.test');

    const mismatch = await resetRoute(
      jsonRequest('http://localhost/api/auth/password/reset', {
        token,
        newPassword: NEW_PASSWORD,
        confirmPassword: 'differentpass9',
      }),
    );
    expect(mismatch.status).toBe(400);
    expect((await mismatch.json()).error).toMatch(/do not match/i);
    expect(await isPasswordResetTokenValid(token)).toBe(true);

    const retry = await resetRoute(
      jsonRequest('http://localhost/api/auth/password/reset', {
        token,
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
      }),
    );
    expect(retry.status).toBe(200);
  });

  it('rejects malformed tokens before the form can be used', async () => {
    expect(await isPasswordResetTokenValid('short')).toBe(false);

    const response = await resetRoute(
      jsonRequest('http://localhost/api/auth/password/reset', {
        token: 'short',
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
      }),
    );
    expect(response.status).toBe(400);
  });

  it('sets the new password, signs out old sessions and invalidates the old password', async () => {
    const indexNumber = 'CSC/2021/036';
    const { token } = await issueResetEmail(indexNumber, 'success@example.test');
    await signIn(indexNumber, OLD_PASSWORD);
    expect((await (await meRoute()).json()).user).not.toBeNull();

    const reset = await resetRoute(
      jsonRequest('http://localhost/api/auth/password/reset', {
        token,
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
      }),
    );
    expect(reset.status).toBe(200);

    expect((await (await meRoute()).json()).user).toBeNull();

    const oldLogin = await loginRoute(
      jsonRequest('http://localhost/api/auth/login', {
        indexNumber,
        password: OLD_PASSWORD,
      }),
    );
    expect(oldLogin.status).toBe(401);

    signOut();
    const newLogin = await loginRoute(
      jsonRequest('http://localhost/api/auth/login', {
        indexNumber,
        password: NEW_PASSWORD,
      }),
    );
    expect(newLogin.status).toBe(200);
  });

  it('installs the expected database objects, permissions and constraints', async () => {
    const state = await withOwner(async (tx) => {
      const functions = await tx.query<{ name: string; securityDefiner: boolean }>(`
        SELECT p.proname AS name, p.prosecdef AS "securityDefiner"
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND p.proname IN (
             'create_email_password_reset',
             'revoke_email_password_reset',
             'inspect_email_password_reset'
           )
      `);
      const index = await tx.query<{ indexname: string }>(`
        SELECT indexname
          FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = 'reset_requests_token_hash_idx'
      `);
      const grants = await tx.query<{ name: string; allowed: boolean }>(`
        SELECT 'create' AS name,
               has_function_privilege(
                 'classvault_app',
                 'public.create_email_password_reset(text,text,timestamptz,text)',
                 'EXECUTE'
               ) AS allowed
        UNION ALL
        SELECT 'revoke' AS name,
               has_function_privilege(
                 'classvault_app',
                 'public.revoke_email_password_reset(uuid)',
                 'EXECUTE'
               ) AS allowed
        UNION ALL
        SELECT 'inspect' AS name,
               has_function_privilege(
                 'classvault_app',
                 'public.inspect_email_password_reset(text)',
                 'EXECUTE'
               ) AS allowed
      `);
      const constraint = await tx.query<{ conname: string }>(`
        SELECT conname
          FROM pg_constraint
         WHERE conrelid = 'public.password_reset_requests'::regclass
           AND conname = 'password_reset_requests_status_check'
      `);
      return { functions, index, grants, constraint };
    });

    expect(state.functions.rows).toHaveLength(3);
    expect(state.functions.rows.every((row) => row.securityDefiner)).toBe(true);
    expect(state.index.rows).toHaveLength(1);
    expect(state.grants.rows).toHaveLength(3);
    expect(state.grants.rows.every((row) => row.allowed)).toBe(true);
    expect(state.constraint.rows).toHaveLength(1);
  });

  it('rate-limits reset requests', async () => {
    const indexNumber = 'CSC/2021/037';
    await registerTestStudent({
      indexNumber,
      email: 'ratelimit@example.test',
      password: OLD_PASSWORD,
    });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await forgotRoute(
        jsonRequest('http://localhost/api/auth/password/forgot', { indexNumber }),
      );
      expect(response.status).toBe(200);
      await response.json();
    }
    expect(fetchMock).toHaveBeenCalledTimes(10);

    const blocked = await forgotRoute(
      jsonRequest('http://localhost/api/auth/password/forgot', { indexNumber }),
    );
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });
});
