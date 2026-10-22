import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approveIndexNumber,
  clearDatabase,
  createTestDatabase,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import { POST as registerRoute } from '@/app/api/auth/register/route';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { POST as logoutRoute } from '@/app/api/auth/logout/route';
import { GET as meRoute } from '@/app/api/auth/me/route';

function jsonRequest(url: string, body: unknown, method = 'POST'): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const PASSWORD = 'password123';

describe('authentication', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  it('registers a student against an approved index number', async () => {
    await approveIndexNumber('CSC/2021/001', 'Ada Mensah');

    const response = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: 'CSC/2021/001',
        password: PASSWORD,
        confirmPassword: PASSWORD,
        displayName: 'Ada Mensah',
      }),
    );

    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.ok).toBe(true);
  });

  it('accepts an all-numeric index number', async () => {
    await approveIndexNumber('20456789', 'Numeric Student');

    const created = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: '20456789',
        password: PASSWORD,
        confirmPassword: PASSWORD,
      }),
    );
    expect(created.status).toBe(201);

    signOut();
    const response = await loginRoute(
      jsonRequest('http://localhost/api/auth/login', {
        indexNumber: '20456789',
        password: PASSWORD,
      }),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.user.indexNumber).toBe('20456789');
    expect(payload.user.role).toBe('student');
  });

  it('refuses to register an index number that was never approved', async () => {
    const response = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: 'CSC/2021/999',
        password: PASSWORD,
        confirmPassword: PASSWORD,
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.ok).toBe(false);
    expect(payload.error).toMatch(/not been approved/i);
  });

  it('refuses to register the same index number twice', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2021/002', password: PASSWORD });

    const response = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: 'CSC/2021/002',
        password: PASSWORD,
        confirmPassword: PASSWORD,
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error).toMatch(/already been used/i);
  });

  it('signs in with the right password and rejects the wrong one', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2021/003', password: PASSWORD });

    const bad = await loginRoute(
      jsonRequest('http://localhost/api/auth/login', {
        indexNumber: 'CSC/2021/003',
        password: 'wrongpassword123',
      }),
    );
    expect(bad.status).toBe(401);

    const good = await loginRoute(
      jsonRequest('http://localhost/api/auth/login', {
        indexNumber: 'CSC/2021/003',
        password: PASSWORD,
      }),
    );
    expect(good.status).toBe(200);

    const setCookie = good.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('cv_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie.toLowerCase()).toContain('samesite=lax');
  });

  it('reports the signed-in user and signs them out again', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2021/004', password: PASSWORD });
    await signIn('CSC/2021/004', PASSWORD);

    const me = await meRoute();
    expect(me.status).toBe(200);
    const payload = await me.json();
    expect(payload.user.role).toBe('student');
    expect(payload.user.indexNumber).toBe('CSC/2021/004');

    const out = await logoutRoute();
    expect(out.status).toBe(200);

    const after = await meRoute();
    const afterPayload = await after.json();
    expect(afterPayload.user).toBeNull();
  });

  it('never returns the password hash to the browser', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2021/005', password: PASSWORD });
    await signIn('CSC/2021/005', PASSWORD);

    const response = await meRoute();
    const text = await response.text();
    expect(text).not.toContain('$argon2');
    expect(text).not.toContain('passwordHash');
  });

  it('does not allow a weak password', async () => {
    await approveIndexNumber('CSC/2021/006');

    const response = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: 'CSC/2021/006',
        password: 'short',
        confirmPassword: 'short',
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error).toMatch(/10 characters/i);
  });

  it('rejects a sign-in attempt for an unknown index number', async () => {
    const response = await loginRoute(
      jsonRequest('http://localhost/api/auth/login', {
        indexNumber: 'CSC/2021/404',
        password: PASSWORD,
      }),
    );

    expect(response.status).toBe(401);
  });
});
