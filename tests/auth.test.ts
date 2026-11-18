import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approveIndexNumber,
  clearDatabase,
  createAccount,
  createTestDatabase,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import { withOwner } from '@/server/db/client';
import { POST as registerRoute } from '@/app/api/auth/register/route';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { POST as logoutRoute } from '@/app/api/auth/logout/route';
import { GET as meRoute } from '@/app/api/auth/me/route';
import { PATCH as profileRoute } from '@/app/api/auth/profile/route';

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
        email: 'ada@example.test',
        programme: 'BSc Computer Science',
        level: '300',
      }),
    );

    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.ok).toBe(true);
    expect(payload.registrationStatus).toBe('approved');
    expect(payload.message).toMatch(/straight away/i);
  });

  it('accepts an all-numeric index number', async () => {
    await approveIndexNumber('20456789', 'Numeric Student');

    const created = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: '20456789',
        password: PASSWORD,
        confirmPassword: PASSWORD,
        displayName: 'Numeric Student',
        email: 'numeric@example.test',
        programme: 'BSc Computer Science',
        level: '100',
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
    expect(payload.user.registrationStatus).toBe('approved');
  });

  it('opens registration to an index number that was never pre-approved', async () => {
    const response = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: 'CSC/2021/999',
        password: PASSWORD,
        confirmPassword: PASSWORD,
        displayName: 'New Applicant',
        email: 'new.applicant@example.test',
        programme: 'BSc Information Technology',
        level: '100',
      }),
    );

    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.ok).toBe(true);
    expect(payload.registrationStatus).toBe('pending');
  });

  it('refuses to register the same index number twice', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2021/002', password: PASSWORD });

    const response = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: 'CSC/2021/002',
        password: PASSWORD,
        confirmPassword: PASSWORD,
        displayName: 'Someone Else',
        email: 'someone.else@example.test',
        programme: 'BSc Computer Science',
        level: '100',
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error).toMatch(/already been used/i);
  });

  it('refuses to register the same e-mail address twice', async () => {
    await registerTestStudent({
      indexNumber: 'CSC/2021/007',
      password: PASSWORD,
      email: 'shared@example.test',
    });

    const response = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: 'CSC/2021/008',
        password: PASSWORD,
        confirmPassword: PASSWORD,
        displayName: 'Second Person',
        email: 'shared@example.test',
        programme: 'BSc Computer Science',
        level: '100',
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error).toMatch(/e-mail address/i);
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

  it('lets a signed-in account change its display name', async () => {
    await registerTestStudent({
      indexNumber: 'CSC/2021/009',
      password: PASSWORD,
      displayName: 'Old Name',
    });
    signOut();
    await signIn('CSC/2021/009', PASSWORD);

    const response = await profileRoute(
      jsonRequest(
        'http://localhost/api/auth/profile',
        { displayName: '  Ama   Serwaa  ' },
        'PATCH',
      ),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.profile.displayName).toBe('Ama Serwaa');

    const me = await meRoute();
    const mePayload = await me.json();
    expect(mePayload.user.displayName).toBe('Ama Serwaa');
  });

  it('lets a signed-in account add and update its email address', async () => {
    const student = await createAccount({
      indexNumber: 'CSC/2021/050',
      password: PASSWORD,
      displayName: 'No Email',
    });
    signOut();
    await signIn('CSC/2021/050', PASSWORD);

    const added = await profileRoute(
      jsonRequest(
        'http://localhost/api/auth/profile',
        { displayName: 'No Email', email: '  New.Email@Example.TEST ' },
        'PATCH',
      ),
    );
    expect(added.status).toBe(200);
    expect((await added.json()).profile.email).toBe('new.email@example.test');

    const stored = await withOwner(async (tx) => {
      const result = await tx.query<{ email: string | null }>(
        'SELECT email FROM public.profiles WHERE id = $1',
        [student.id],
      );
      return result.rows[0]?.email;
    });
    expect(stored).toBe('new.email@example.test');

    const updated = await profileRoute(
      jsonRequest(
        'http://localhost/api/auth/profile',
        { displayName: 'No Email', email: 'second@example.test' },
        'PATCH',
      ),
    );
    expect(updated.status).toBe(200);
    expect((await updated.json()).profile.email).toBe('second@example.test');
  });

  it('rejects an invalid or already registered email address', async () => {
    await registerTestStudent({
      indexNumber: 'CSC/2021/051',
      password: PASSWORD,
      email: 'taken@example.test',
    });
    await createAccount({ indexNumber: 'CSC/2021/052', password: PASSWORD });
    signOut();
    await signIn('CSC/2021/052', PASSWORD);

    const invalid = await profileRoute(
      jsonRequest(
        'http://localhost/api/auth/profile',
        { displayName: 'Email Tester', email: 'not-an-email' },
        'PATCH',
      ),
    );
    expect(invalid.status).toBe(400);

    const duplicate = await profileRoute(
      jsonRequest(
        'http://localhost/api/auth/profile',
        { displayName: 'Email Tester', email: 'TAKEN@example.test' },
        'PATCH',
      ),
    );
    expect(duplicate.status).toBe(400);
    expect((await duplicate.json()).error).toMatch(/already registered/i);
  });

  it('refuses a profile update with an empty name or from a signed-out visitor', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2021/010', password: PASSWORD });
    signOut();
    await signIn('CSC/2021/010', PASSWORD);

    const empty = await profileRoute(
      jsonRequest('http://localhost/api/auth/profile', { displayName: '   ' }, 'PATCH'),
    );
    expect(empty.status).toBe(400);

    signOut();
    const anonymous = await profileRoute(
      jsonRequest('http://localhost/api/auth/profile', { displayName: 'New Name' }, 'PATCH'),
    );
    expect(anonymous.status).toBe(401);
  });

  it('requires a programme and level when registering', async () => {
    await approveIndexNumber('CSC/2021/011');

    const noProgramme = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: 'CSC/2021/011',
        password: PASSWORD,
        confirmPassword: PASSWORD,
        displayName: 'Missing Programme',
        email: 'missing.programme@example.test',
        level: '100',
      }),
    );
    expect(noProgramme.status).toBe(400);
    expect((await noProgramme.json()).error).toMatch(/programme/i);

    const noLevel = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: 'CSC/2021/011',
        password: PASSWORD,
        confirmPassword: PASSWORD,
        displayName: 'Missing Level',
        email: 'missing.level@example.test',
        programme: 'BSc Computer Science',
      }),
    );
    expect(noLevel.status).toBe(400);
    expect((await noLevel.json()).error).toMatch(/level/i);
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
        displayName: 'Weak Password',
        email: 'weak@example.test',
        programme: 'BSc Computer Science',
        level: '100',
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error).toMatch(/6 characters/i);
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
