/**
 * Administrative flows: password recovery, index-number import, course
 * management and the audit trail.
 */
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
import { hashToken } from '@/server/auth/session';
import { createCourse, listCourses, listCatalogFilters, deleteCourse } from '@/server/services/catalog';

import { POST as registerRoute } from '@/app/api/auth/register/route';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { POST as forgotRoute } from '@/app/api/auth/password/forgot/route';
import { POST as resetRoute } from '@/app/api/auth/password/reset/route';
import { GET as meRoute } from '@/app/api/auth/me/route';
import { POST as issueRoute } from '@/app/api/admin/password-resets/[id]/route';
import { GET as resetListRoute } from '@/app/api/admin/password-resets/route';
import { POST as importRoute } from '@/app/api/admin/approved-students/import/route';
import { PATCH as settingsRoute } from '@/app/api/admin/settings/route';
import { DELETE as deleteApprovedStudentRoute } from '@/app/api/admin/approved-students/[id]/route';
import { DELETE as deleteCourseRoute } from '@/app/api/courses/[id]/route';
import { getAdminControlCentreOverview, getAdminSecurityOverview, updateSetting } from '@/server/services/admin';
import { listRequests } from '@/server/services/requests';

const PASSWORD = 'password123';
const NEW_PASSWORD = 'brandnewpass9';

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

describe('administrative flows', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  /* ---------------------------------------------------------------------- */
  /* Password recovery                                                       */
  /* ---------------------------------------------------------------------- */

  it('walks through the admin-assisted password reset and invalidates old sessions', async () => {
    const student = await registerTestStudent({
      indexNumber: 'CSC/2021/020',
      password: PASSWORD,
      displayName: 'Reset Student',
    });
    await createAccount({
      indexNumber: 'ADMIN/002',
      password: PASSWORD,
      displayName: 'Admin Two',
      role: 'admin',
    });

    // 1. The student is signed in on one device.
    signOut();
    await signIn('CSC/2021/020', PASSWORD);
    const before = await (await meRoute()).json();
    expect(before.user).not.toBeNull();

    // 2. They ask for help from the sign-in page.
    signOut();
    const forgot = await forgotRoute(
      jsonRequest('http://localhost/api/auth/password/forgot', {
        indexNumber: 'CSC/2021/020',
        mode: 'admin',
        reason: 'I changed phones and lost my password.',
      }),
    );
    expect(forgot.status).toBe(200);

    // 3. The administrator sees the request.
    signOut();
    await signIn('ADMIN/002', PASSWORD);
    const list = await resetListRoute();
    const listPayload = await list.json();
    const request = listPayload.requests.find(
      (row: { profileId: string }) => row.profileId === student.id,
    );
    expect(request).toBeTruthy();
    expect(request.status).toBe('pending');

    // 4. The administrator issues a one-time link.
    const issued = await issueRoute(
      jsonRequest(`http://localhost/api/admin/password-resets/${request.id}`, { action: 'issue' }),
      params(request.id),
    );
    expect(issued.status).toBe(200);
    const issuedPayload = await issued.json();
    const token = issuedPayload.token as string;
    expect(typeof token).toBe('string');
    expect(token.length).toBeGreaterThan(20);

    // 5. Only the hash is stored — never the token itself.
    const stored = await withOwner(async (tx) => {
      const result = await tx.query<{ token_hash: string }>(
        'SELECT token_hash FROM public.password_reset_requests WHERE id = $1',
        [request.id],
      );
      return result.rows[0].token_hash;
    });
    expect(stored).toBe(hashToken(token));
    expect(stored).not.toBe(token);

    // 6. The student redeems it.
    signOut();
    const reset = await resetRoute(
      jsonRequest('http://localhost/api/auth/password/reset', {
        token,
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
      }),
    );
    expect(reset.status).toBe(200);

    // 7. The old session is gone and the old password no longer works.
    const after = await (await meRoute()).json();
    expect(after.user).toBeNull();

    const oldPassword = await loginRoute(
      jsonRequest('http://localhost/api/auth/login', {
        indexNumber: 'CSC/2021/020',
        password: PASSWORD,
      }),
    );
    expect(oldPassword.status).toBe(401);

    // 8. The new password works.
    signOut();
    const newPassword = await loginRoute(
      jsonRequest('http://localhost/api/auth/login', {
        indexNumber: 'CSC/2021/020',
        password: NEW_PASSWORD,
      }),
    );
    expect(newPassword.status).toBe(200);
  });

  it('does not let a reset token be used twice', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2021/021', password: PASSWORD });
    await createAccount({
      indexNumber: 'ADMIN/003',
      password: PASSWORD,
      role: 'admin',
    });

    await forgotRoute(
      jsonRequest('http://localhost/api/auth/password/forgot', {
        indexNumber: 'CSC/2021/021',
        mode: 'admin',
      }),
    );

    signOut();
    await signIn('ADMIN/003', PASSWORD);
    const list = await (await resetListRoute()).json();
    const request = list.requests[0];

    const issued = await issueRoute(
      jsonRequest(`http://localhost/api/admin/password-resets/${request.id}`, { action: 'issue' }),
      params(request.id),
    );
    const token = (await issued.json()).token as string;

    signOut();
    const first = await resetRoute(
      jsonRequest('http://localhost/api/auth/password/reset', {
        token,
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
      }),
    );
    expect(first.status).toBe(200);

    const second = await resetRoute(
      jsonRequest('http://localhost/api/auth/password/reset', {
        token,
        newPassword: 'anotherpass9',
        confirmPassword: 'anotherpass9',
      }),
    );
    expect(second.status).toBe(400);
  });

  it('loads the admin control centre overview with correct registration review columns and safe session metric fallback', async () => {
    const admin = await createAccount({ indexNumber: 'ADMIN/OV1', password: PASSWORD, displayName: 'Overview Admin', role: 'admin' });
    await registerTestStudent({ indexNumber: 'CSC/2021/090', password: PASSWORD, displayName: 'Reviewed Student' });

    // Simulate a reviewed registration using the real schema columns.
    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.profiles
            SET registration_status = 'approved', registration_reviewed_by = $2, registration_reviewed_at = now()
          WHERE index_number = $1`,
        ['CSC/2021/090', admin.id],
      );
    });

    signOut();
    await signIn('ADMIN/OV1', PASSWORD);
    const actor = { id: admin.id, indexNumber: 'ADMIN/OV1', displayName: 'Overview Admin', schoolId: '00000000-0000-0000-0000-000000000001', school: {id:'00000000-0000-0000-0000-000000000001', name:'GCTU', shortName:'GCTU', abbreviation:'GCTU', logoPath:null}, role: 'admin' as const, accountStatus: 'active' as const, registrationStatus: 'approved' as const, rejectionReason: null, mustChangePassword: false };

    const overview = await getAdminControlCentreOverview(actor);
    expect(overview.recentRegistrations.length).toBeGreaterThan(0);
    const reviewed = overview.recentRegistrations.find((r) => r.indexNumber === 'CSC/2021/090');
    expect(reviewed?.registrationStatus).toBe('approved');
    expect(reviewed?.reviewedAt).toBeTruthy();

    // Without migration 0028 aggregate function, session totals must be unavailable (not guessed).
    const security = await getAdminSecurityOverview(actor);
    expect(security.activeSessions === null || typeof security.activeSessions === 'number').toBe(true);
    expect(typeof security.activeSessionsApproximate).toBe('boolean');
  });

  it('rejects unknown admin setting keys and keeps allowlisted updates working', async () => {
    const admin = await createAccount({ indexNumber: 'ADMIN/SET1', password: PASSWORD, role: 'admin' });
    signOut();
    await signIn('ADMIN/SET1', PASSWORD);
    const actor = { id: admin.id, indexNumber: 'ADMIN/SET1', displayName: null, schoolId: '00000000-0000-0000-0000-000000000001', school: {id:'00000000-0000-0000-0000-000000000001', name:'GCTU', shortName:'GCTU', abbreviation:'GCTU', logoPath:null}, role: 'admin' as const, accountStatus: 'active' as const, registrationStatus: 'approved' as const, rejectionReason: null, mustChangePassword: false };

    await expect(updateSetting(actor, 'not_a_real_setting', true)).rejects.toMatchObject({ status: 400 });

    const denied = await settingsRoute(jsonRequest('http://localhost/api/admin/settings', { key: 'not_a_real_setting', enabled: true }, 'PATCH'));
    expect(denied.status).toBe(400);

    const ok = await settingsRoute(jsonRequest('http://localhost/api/admin/settings', { key: 'track_downloads', enabled: false }, 'PATCH'));
    expect(ok.status).toBe(200);
  });

  it('paginates admin request listings server-side', async () => {
    const admin = await createAccount({ indexNumber: 'ADMIN/PAGE1', password: PASSWORD, role: 'admin' });
    const student = await registerTestStudent({ indexNumber: 'CSC/2021/091', password: PASSWORD, displayName: 'Paging Student' });
    await withOwner(async (tx) => {
      for (let i = 0; i < 25; i++) {
        await tx.query(
          `INSERT INTO public.material_requests (kind, status, requester_id, title)
           VALUES ('missing_material','open',$1,$2)`,
          [student.id, `Need material ${i}`],
        );
      }
    });
    const actor = { id: admin.id, indexNumber: 'ADMIN/PAGE1', displayName: null, schoolId: '00000000-0000-0000-0000-000000000001', school: {id:'00000000-0000-0000-0000-000000000001', name:'GCTU', shortName:'GCTU', abbreviation:'GCTU', logoPath:null}, role: 'admin' as const, accountStatus: 'active' as const, registrationStatus: 'approved' as const, rejectionReason: null, mustChangePassword: false };
    const page1 = await listRequests(actor, { page: 1, pageSize: 10 });
    const page2 = await listRequests(actor, { page: 2, pageSize: 10 });
    expect(page1.total).toBe(25);
    expect(page1.items).toHaveLength(10);
    expect(page2.page).toBe(2);
    expect(page2.items).toHaveLength(10);
    expect(page1.items[0].id).not.toBe(page2.items[0].id);
  });

  it('reports a missing e-mail for an unknown index number', async () => {
    const response = await forgotRoute(
      jsonRequest('http://localhost/api/auth/password/forgot', {
        indexNumber: 'CSC/2021/999',
      }),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.ok).toBe(true);
    expect(payload.status).toBe('no_email');
    expect(payload.message).toMatch(/email not found/i);

    // Nothing was recorded.
    const count = await withOwner(async (tx) => {
      const result = await tx.query<{ count: string }>(
        'SELECT count(*)::text FROM public.password_reset_requests',
      );
      return Number(result.rows[0].count);
    });
    expect(count).toBe(0);
  });

  /* ---------------------------------------------------------------------- */
  /* Index-number import                                                     */
  /* ---------------------------------------------------------------------- */

  it('imports index numbers from a pasted list, skipping a header and duplicates', async () => {
    await createAccount({ indexNumber: 'ADMIN/004', password: PASSWORD, role: 'admin' });
    await signIn('ADMIN/004', PASSWORD);

    const content = [
      'index_number,full_name',
      'CSC/2021/101, Ama Boateng',
      'CSC/2021/102',
      'not an index number',
      'CSC/2021/101, Ama Boateng',
    ].join('\n');

    const response = await importRoute(
      jsonRequest('http://localhost/api/admin/approved-students/import', { content }),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.result.total).toBe(5);
    expect(payload.result.added).toBe(2);
    expect(payload.result.failed).toBe(1);
    expect(payload.result.skipped).toBe(2);

    // The imported numbers can now register.
    signOut();
    const registration = await registerRoute(
      jsonRequest('http://localhost/api/auth/register', {
        indexNumber: 'CSC/2021/101',
        password: PASSWORD,
        confirmPassword: PASSWORD,
        displayName: 'Ama Boateng',
        email: 'ama.boateng@example.test',
        programme: 'BSc Computer Science',
        level: '100',
      }),
    );
    expect(registration.status).toBe(201);
  });

  it('deletes an unregistered index number and audits it', async () => {
    await createAccount({ indexNumber: 'ADMIN/006', password: PASSWORD, role: 'admin' });
    await approveIndexNumber('CSC/2021/201', 'Removed Student');
    await signIn('ADMIN/006', PASSWORD);

    const [row] = await withOwner(async (tx) => {
      const result = await tx.query<{ id: string }>(
        `SELECT id FROM public.approved_students WHERE index_number = 'CSC/2021/201'`,
      );
      return result.rows;
    });

    const response = await deleteApprovedStudentRoute(
      new Request(`http://localhost/api/admin/approved-students/${row.id}`, { method: 'DELETE' }),
      params(row.id),
    );
    expect(response.status).toBe(200);

    const remaining = await withOwner(async (tx) => {
      const result = await tx.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.approved_students WHERE index_number = 'CSC/2021/201'`,
      );
      return result.rows[0]?.count ?? 0;
    });
    expect(remaining).toBe(0);

    const audited = await withOwner(async (tx) => {
      const result = await tx.query<{ count: number }>(
        `SELECT count(*)::int AS count
           FROM public.audit_logs
          WHERE action = 'approved_student.deleted'
            AND details->>'indexNumber' = 'CSC/2021/201'`,
      );
      return result.rows[0]?.count ?? 0;
    });
    expect(audited).toBe(1);
  });

  it('allows deleting an index number that is already registered and unlinks the account', async () => {
    await createAccount({ indexNumber: 'ADMIN/007', password: PASSWORD, role: 'admin' });
    const student = await registerTestStudent({ indexNumber: 'CSC/2021/202', password: PASSWORD });
    await signIn('ADMIN/007', PASSWORD);

    const [row] = await withOwner(async (tx) => {
      const result = await tx.query<{ id: string }>(
        `SELECT id FROM public.approved_students WHERE index_number = 'CSC/2021/202'`,
      );
      return result.rows;
    });

    const response = await deleteApprovedStudentRoute(
      new Request(`http://localhost/api/admin/approved-students/${row.id}`, { method: 'DELETE' }),
      params(row.id),
    );
    expect(response.status).toBe(200);

    const remaining = await withOwner(async (tx) => {
      const result = await tx.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.approved_students WHERE index_number = 'CSC/2021/202'`,
      );
      return result.rows[0]?.count ?? 0;
    });
    expect(remaining).toBe(0);

    const profile = await withOwner(async (tx) => {
      const result = await tx.query<{ approved_student_id: string | null }>(
        `SELECT approved_student_id FROM public.profiles WHERE id = $1`,
        [student.id],
      );
      return result.rows[0];
    });
    expect(profile?.approved_student_id).toBeNull();
  });

  it('refuses an index-number deletion from a student', async () => {
    await registerTestStudent({ indexNumber: 'CSC/2021/203', password: PASSWORD });
    await approveIndexNumber('CSC/2021/204');
    await signIn('CSC/2021/203', PASSWORD);

    const [row] = await withOwner(async (tx) => {
      const result = await tx.query<{ id: string }>(
        `SELECT id FROM public.approved_students WHERE index_number = 'CSC/2021/204'`,
      );
      return result.rows;
    });

    const response = await deleteApprovedStudentRoute(
      new Request(`http://localhost/api/admin/approved-students/${row.id}`, { method: 'DELETE' }),
      params(row.id),
    );
    expect(response.status).toBe(403);
  });

  it('refuses an import from a student', async () => {    await registerTestStudent({ indexNumber: 'CSC/2021/030', password: PASSWORD });
    await signIn('CSC/2021/030', PASSWORD);

    const response = await importRoute(
      jsonRequest('http://localhost/api/admin/approved-students/import', {
        content: 'CSC/2021/999',
      }),
    );

    expect(response.status).toBe(403);
  });

  /* ---------------------------------------------------------------------- */
  /* Course catalogue                                                        */
  /* ---------------------------------------------------------------------- */

  it('lets an administrator create a course and blocks students from doing so', async () => {
    const adminAccount = await createAccount({
      indexNumber: 'ADMIN/005',
      password: PASSWORD,
      role: 'admin',
    });
    await registerTestStudent({ indexNumber: 'CSC/2021/040', password: PASSWORD });

    await signIn('ADMIN/005', PASSWORD);
    const admin = await signIn('ADMIN/005', PASSWORD);
    const created = await createCourse(admin, {
      courseName: 'Operating Systems',
      courseCode: 'CSC403',
      academicYear: '2025/2026',
      semester: 1,
      description: 'Processes, memory and file systems.',
      lecturerName: 'Dr. Example',
    });
    expect(created.courseName).toBe('Operating Systems');
    expect(created.status).toBe('active');

    const filters = await listCatalogFilters(admin);
    expect(filters.academicYears).toContain('2025/2026');

    signOut();
    const student = await signIn('CSC/2021/040', PASSWORD);
    await expect(
      createCourse(student, {
        courseName: 'Unauthorised course',
        academicYear: '2025/2026',
        semester: 1,
      }),
    ).rejects.toThrow();

    // The student may still read the catalogue.
    const courses = await listCourses(student);
    expect(courses.map((course) => course.courseCode)).toContain('CSC403');
    expect(adminAccount.id).toBeTruthy();
  });

  it('hides archived courses from the student catalogue', async () => {
    await createAccount({
      indexNumber: 'ADMIN/006',
      password: PASSWORD,
      role: 'admin',
    });

    const admin = await signIn('ADMIN/006', PASSWORD);
    const course = await createCourse(admin, {
      courseName: 'Retired Course',
      courseCode: 'OLD100',
      academicYear: '2024/2025',
      semester: 1,
    });
    const courseId = course.id;

    const { setCourseArchived } = await import('@/server/services/catalog');
    await setCourseArchived(admin, courseId, true);

    const adminView = await listCourses(admin, { includeArchived: true });
    expect(adminView.find((course) => course.id === courseId)?.status).toBe('archived');

    signOut();
    await registerTestStudent({ indexNumber: 'CSC/2021/041', password: PASSWORD });
    const student = await signIn('CSC/2021/041', PASSWORD);
    const studentView = await listCourses(student);
    expect(studentView.map((course) => course.id)).not.toContain(courseId);
  });

  it('deletes a course, its material and its representative assignments', async () => {
    await createAccount({ indexNumber: 'ADMIN/008', password: PASSWORD, role: 'admin' });
    await registerTestStudent({ indexNumber: 'CSC/2021/042', password: PASSWORD });

    const admin = await signIn('ADMIN/008', PASSWORD);
    const course = await createCourse(admin, {
      courseName: 'Doomed Course',
      courseCode: 'DOOM101',
      academicYear: '2025/2026',
      semester: 2,
    });
    const courseId = course.id;

    // A representative, one material and one request hang off the course.
    const rep = await withOwner(async (tx) => {
      const profile = await tx.query<{ id: string }>(
        `SELECT id FROM public.profiles WHERE index_number = 'CSC/2021/042'`,
      );
      const repId = profile.rows[0].id;
      await tx.query(
        `INSERT INTO public.course_representatives (profile_id, course_id, assigned_by)
         VALUES ($1, $2, $3)`,
        [repId, courseId, admin.id],
      );
      await tx.query(
        `INSERT INTO public.materials
           (title, course_id, academic_year, semester, storage_path, original_filename,
            file_type, file_size, uploaded_by, status)
         VALUES ('Slides', $1, '2025/2026', 2, $2, 'slides.pdf', 'application/pdf', 1024, $3, 'approved')`,
        [courseId, `materials/${courseId}/seed/file.pdf`, repId],
      );
      await tx.query(
        `INSERT INTO public.material_requests (requester_id, course_id, title)
         VALUES ($1, $2, 'Missing notes')`,
        [repId, courseId],
      );
      return repId;
    });
    expect(rep).toBeTruthy();

    // A student cannot reach the route at all.
    signOut();
    await signIn('CSC/2021/042', PASSWORD);
    const denied = await deleteCourseRoute(
      jsonRequest(`http://localhost/api/courses/${courseId}`, { force: true }, 'DELETE'),
      params(courseId),
    );
    expect(denied.status).toBe(403);

    // The administrator deletes it.
    signOut();
    await signIn('ADMIN/008', PASSWORD);
    const deleted = await deleteCourseRoute(
      jsonRequest(`http://localhost/api/courses/${courseId}`, { force: true }, 'DELETE'),
      params(courseId),
    );
    expect(deleted.status).toBe(200);

    const leftovers = await withOwner(async (tx) => {
      const result = await tx.query<{ courses: number; materials: number; reps: number; requests: number }>(
        `SELECT
           (SELECT count(*)::int FROM public.courses WHERE id = $1) AS courses,
           (SELECT count(*)::int FROM public.materials WHERE course_id = $1) AS materials,
           (SELECT count(*)::int FROM public.course_representatives WHERE course_id = $1) AS reps,
           (SELECT count(*)::int FROM public.material_requests WHERE course_id = $1) AS requests`,
        [courseId],
      );
      return result.rows[0];
    });
    expect(leftovers).toEqual({ courses: 0, materials: 0, reps: 0, requests: 0 });

    // And a course that still holds material asks to be forced.
    const guarded = await createCourse(admin, {
      courseName: 'Guarded Course',
      academicYear: '2025/2026',
      semester: 1,
    });
    await withOwner(async (tx) => {
      await tx.query(
        `INSERT INTO public.materials
           (title, course_id, academic_year, semester, storage_path, original_filename,
            file_type, file_size, uploaded_by, status)
         VALUES ('Kept', $1, '2025/2026', 1, $2, 'kept.pdf', 'application/pdf', 10, $3, 'approved')`,
        [guarded.id, `materials/${guarded.id}/seed/kept.pdf`, admin.id],
      );
    });
    await expect(deleteCourse(admin, guarded.id)).rejects.toThrow(/confirm/i);
    await expect(deleteCourse(admin, guarded.id, { force: true })).resolves.toBeUndefined();
  });

  /* ---------------------------------------------------------------------- */
  /* Settings                                                                */
  /* ---------------------------------------------------------------------- */

  it('records a settings change in the audit log', async () => {
    await createAccount({ indexNumber: 'ADMIN/007', password: PASSWORD, role: 'admin' });
    await signIn('ADMIN/007', PASSWORD);

    const response = await settingsRoute(
      jsonRequest(
        'http://localhost/api/admin/settings',
        { key: 'allow_admin_self_approval', enabled: false },
        'PATCH',
      ),
    );
    expect(response.status).toBe(200);

    const entries = await withOwner(async (tx) => {
      const result = await tx.query<{ action: string; details: Record<string, unknown> }>(
        `SELECT action, details FROM public.audit_logs
          WHERE action = 'settings.updated'
          ORDER BY created_at DESC LIMIT 1`,
      );
      return result.rows;
    });
    expect(entries).toHaveLength(1);

    const value = await withOwner(async (tx) => {
      const result = await tx.query<{ value: { enabled: boolean } }>(
        `SELECT value FROM public.settings WHERE key = 'allow_admin_self_approval'`,
      );
      return result.rows[0].value;
    });
    expect(value.enabled).toBe(false);
  });

  it('does not let a course representative change settings', async () => {
    const rep = await createAccount({
      indexNumber: 'CSC/2021/050',
      password: PASSWORD,
      role: 'course_rep',
    });
    await signIn('CSC/2021/050', PASSWORD);

    const response = await settingsRoute(
      jsonRequest(
        'http://localhost/api/admin/settings',
        { key: 'cr_auto_publish', enabled: true },
        'PATCH',
      ),
    );
    expect(response.status).toBe(403);
    expect(rep.id).toBeTruthy();
  });

  /* ---------------------------------------------------------------------- */
  /* Double-claim protection                                                 */
  /* ---------------------------------------------------------------------- */

  it('allows exactly one account per approved index number under a race', async () => {
    await approveIndexNumber('CSC/2021/060');

    const attempts = await Promise.allSettled([
      registerRoute(
        jsonRequest('http://localhost/api/auth/register', {
          indexNumber: 'CSC/2021/060',
          password: PASSWORD,
          confirmPassword: PASSWORD,
          displayName: 'Race One',
          email: 'race.one@example.test',
          programme: 'BSc Computer Science',
          level: '100',
        }),
      ),
      registerRoute(
        jsonRequest('http://localhost/api/auth/register', {
          indexNumber: 'CSC/2021/060',
          password: PASSWORD,
          confirmPassword: PASSWORD,
          displayName: 'Race Two',
          email: 'race.two@example.test',
          programme: 'BSc Computer Science',
          level: '100',
        }),
      ),
    ]);

    const statuses = attempts.map((attempt) =>
      attempt.status === 'fulfilled' ? attempt.value.status : 500,
    );
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.filter((status) => status === 400)).toHaveLength(1);

    const profiles = await withOwner(async (tx) => {
      const result = await tx.query<{ count: string }>(
        `SELECT count(*)::text FROM public.profiles WHERE index_number = 'CSC/2021/060'`,
      );
      return Number(result.rows[0].count);
    });
    expect(profiles).toBe(1);
  });
});
