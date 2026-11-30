/**
 * Self-registration with administrator approval and course assignment.
 *
 * Every new account can sign in but can read nothing until an administrator
 * approves it and selects its initial courses. Pending and rejected accounts
 * are refused by the service layer and by row-level security underneath it.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import { POST as registerRoute } from '@/app/api/auth/register/route';
import { GET as materialsRoute } from '@/app/api/materials/route';
import { GET as assignmentsRoute } from '@/app/api/assignments/route';
import { GET as meRoute } from '@/app/api/auth/me/route';
import { GET as registrationsRoute } from '@/app/api/admin/registrations/route';
import { PATCH as reviewRoute } from '@/app/api/admin/registrations/[id]/route';
import { withActor, withOwner } from '@/server/db/client';
import { listMyCourses } from '@/server/services/catalog';

const PASSWORD = 'password123';

function jsonRequest(url: string, body: unknown, method = 'POST'): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function params(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

async function approveIndex(id: string): Promise<void> {
  // `registerTestStudent` creates the account; with approve:false it stays
  // pending, exactly as a self-registration would.
  await registerTestStudent({
    indexNumber: id,
    password: PASSWORD,
    displayName: `Applicant ${id}`,
    approve: false,
  });
}

describe('registration approval', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  it('lets a pending account sign in but refuses it the library', async () => {
    await approveIndex('CSC/2021/301');
    signOut();

    const actor = await signIn('CSC/2021/301', PASSWORD);
    expect(actor.registrationStatus).toBe('pending');

    const me = await meRoute();
    const mePayload = await me.json();
    expect(mePayload.user.registrationStatus).toBe('pending');

    const denied = await materialsRoute(new Request('http://localhost/api/materials'));
    expect(denied.status).toBe(403);

    const deniedAssignments = await assignmentsRoute(
      new Request('http://localhost/api/assignments'),
    );
    expect(deniedAssignments.status).toBe(403);
  });

  it('keeps a pre-approved index number pending until courses are assigned', async () => {
    await createAccount({ indexNumber: 'ADMIN/300', password: PASSWORD, role: 'admin' });
    const response = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: 'CSC/2021/300',
        password: PASSWORD,
        confirmPassword: PASSWORD,
        displayName: 'Pre-approved Applicant',
        email: 'preapproved@example.test',
        programme: 'BSc Computer Science',
        level: '300',
      }),
    );
    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.registrationStatus).toBe('pending');

    signOut();
    const actor = await signIn('CSC/2021/300', PASSWORD);
    expect(actor.registrationStatus).toBe('pending');

    const materials = await materialsRoute(new Request('http://localhost/api/materials'));
    expect(materials.status).toBe(403);
  });

  it('shows pending registrations to an administrator and approves one with courses', async () => {
    await createAccount({ indexNumber: 'ADMIN/301', password: PASSWORD, role: 'admin' });
    await approveIndex('CSC/2021/302');
    const matchingCourse = await createCourse({
      courseName: 'Computer Science Course',
      courseCode: 'CSC301',
      academicYear: '2026/2027',
      semester: 1,
    });
    const otherCourse = await createCourse({
      courseName: 'Unassigned Course',
      courseCode: 'CSC302',
      academicYear: '2026/2027',
      semester: 1,
    });
    signOut();

    await signIn('CSC/2021/302', PASSWORD);
    const before = await materialsRoute(new Request('http://localhost/api/materials'));
    expect(before.status).toBe(403);

    signOut();
    await signIn('ADMIN/301', PASSWORD);

    const list = await registrationsRoute(
      new Request('http://localhost/api/admin/registrations?status=pending'),
    );
    expect(list.status).toBe(200);
    const payload = await list.json();
    expect(payload.total).toBeGreaterThanOrEqual(1);
    const registration = payload.items.find(
      (item: { indexNumber: string }) => item.indexNumber === 'CSC/2021/302',
    );
    expect(registration).toBeTruthy();

    const withoutCourses = await reviewRoute(
      jsonRequest(
        `http://localhost/api/admin/registrations/${registration.id}`,
        { decision: 'approved' },
        'PATCH',
      ),
      params(registration.id),
    );
    expect(withoutCourses.status).toBe(400);

    const approved = await reviewRoute(
      jsonRequest(
        `http://localhost/api/admin/registrations/${registration.id}`,
        { decision: 'approved', courseIds: [matchingCourse, matchingCourse] },
        'PATCH',
      ),
      params(registration.id),
    );
    expect(approved.status).toBe(200);

    const enrollments = await withOwner(async (tx) => {
      const result = await tx.query<{ course_id: string }>(
        `SELECT course_id FROM public.course_enrollments WHERE student_id = $1`,
        [registration.id],
      );
      return result.rows;
    });
    expect(enrollments.map((row) => row.course_id)).toEqual([matchingCourse]);

    signOut();
    const student = await signIn('CSC/2021/302', PASSWORD);
    const after = await materialsRoute(new Request('http://localhost/api/materials'));
    expect(after.status).toBe(200);
    const courses = await listMyCourses(student);
    expect(courses.map((course) => course.id)).toEqual([matchingCourse]);
    expect(courses.map((course) => course.id)).not.toContain(otherCourse);
  });

  it('refuses to enroll an approved student in an archived course', async () => {
    await createAccount({ indexNumber: 'ADMIN/303', password: PASSWORD, role: 'admin' });
    await approveIndex('CSC/2021/306');
    const archived = await createCourse({
      courseName: 'Archived Course',
      courseCode: 'CSC306',
      academicYear: '2025/2026',
      semester: 1,
    });
    await withOwner(async (tx) => {
      await tx.query(`UPDATE public.courses SET status = 'archived' WHERE id = $1`, [archived]);
    });
    signOut();
    await signIn('ADMIN/303', PASSWORD);

    const list = await registrationsRoute(
      new Request('http://localhost/api/admin/registrations?status=pending'),
    );
    const payload = await list.json();
    const registration = payload.items.find(
      (item: { indexNumber: string }) => item.indexNumber === 'CSC/2021/306',
    );

    const approved = await reviewRoute(
      jsonRequest(
        `http://localhost/api/admin/registrations/${registration.id}`,
        { decision: 'approved', courseIds: [archived] },
        'PATCH',
      ),
      params(registration.id),
    );
    expect(approved.status).toBe(404);

    const stillPending = await withOwner(async (tx) => {
      const result = await tx.query<{ registration_status: string }>(
        'SELECT registration_status FROM public.profiles WHERE id = $1',
        [registration.id],
      );
      return result.rows[0].registration_status;
    });
    expect(stillPending).toBe('pending');
  });

  it('rejects with a reason and keeps the account locked out', async () => {
    await createAccount({ indexNumber: 'ADMIN/302', password: PASSWORD, role: 'admin' });
    await approveIndex('CSC/2021/303');
    signOut();

    await signIn('ADMIN/302', PASSWORD);
    const list = await registrationsRoute(
      new Request('http://localhost/api/admin/registrations?status=pending'),
    );
    const payload = await list.json();
    const registration = payload.items.find(
      (item: { indexNumber: string }) => item.indexNumber === 'CSC/2021/303',
    );

    const rejected = await reviewRoute(
      jsonRequest(
        `http://localhost/api/admin/registrations/${registration.id}`,
        { decision: 'rejected', reason: 'Index number not on our list.' },
        'PATCH',
      ),
      params(registration.id),
    );
    expect(rejected.status).toBe(200);

    signOut();
    await signIn('CSC/2021/303', PASSWORD);
    const me = await meRoute();
    const mePayload = await me.json();
    expect(mePayload.user.registrationStatus).toBe('rejected');
    expect(mePayload.user.rejectionReason).toMatch(/not on our list/i);

    const denied = await materialsRoute(new Request('http://localhost/api/materials'));
    expect(denied.status).toBe(403);
  });

  it('hides published timetables from a pending account at the database layer', async () => {
    const admin = await createAccount({
      indexNumber: 'ADMIN/305',
      password: PASSWORD,
      role: 'admin',
    });
    const pending = await registerTestStudent({
      indexNumber: 'CSC/2021/305',
      password: PASSWORD,
      approve: false,
    });

    await withOwner(async (tx) => {
      await tx.query(
        `INSERT INTO public.timetables
           (title, academic_year, semester, storage_path, original_filename,
            file_type, file_size, uploaded_by, status, published_at)
         VALUES ('Semester timetable', '2025/2026', 1, 'timetables/1/file.pdf',
                 'file.pdf', 'application/pdf', 100, $1, 'active', now())`,
        [admin.id],
      );
    });

    const asPending = await withActor(pending.id, async (tx) => {
      const result = await tx.query<{ n: number | string }>(
        'SELECT count(*)::int AS n FROM public.timetables',
      );
      return Number(result.rows[0]?.n ?? 0);
    });
    expect(asPending).toBe(0);

    const asAdmin = await withActor(admin.id, async (tx) => {
      const result = await tx.query<{ n: number | string }>(
        'SELECT count(*)::int AS n FROM public.timetables',
      );
      return Number(result.rows[0]?.n ?? 0);
    });
    expect(asAdmin).toBe(1);
  });

  it('refuses registration review from a student', async () => {
    await approveIndex('CSC/2021/304');
    signOut();
    await signIn('CSC/2021/304', PASSWORD);

    const response = await registrationsRoute(
      new Request('http://localhost/api/admin/registrations'),
    );
    expect(response.status).toBe(403);
  });
});
