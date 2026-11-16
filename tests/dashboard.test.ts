import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDashboardInsights, getDashboardStorage } from '@/server/services/dashboard';
import {
  appointRepresentative,
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  enrollTestStudent,
  registerTestStudent,
  signIn,
} from './helpers';
import { withOwner } from '@/server/db/client';

const PASSWORD = 'password123';

describe('role-aware dashboard insights', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
  });

  it('scopes representative and student analytics and excludes draft attendance', async () => {
    const adminAccount = await createAccount({
      indexNumber: 'ADMIN/DASHBOARD',
      password: PASSWORD,
      role: 'admin',
      displayName: 'Dashboard Admin',
    });
    const repAccount = await registerTestStudent({
      indexNumber: 'REP/DASHBOARD',
      password: PASSWORD,
      displayName: 'Dashboard Representative',
    });
    const studentAccount = await registerTestStudent({
      indexNumber: 'STUDENT/DASHBOARD',
      password: PASSWORD,
      displayName: 'Dashboard Student',
    });
    const firstCourse = await createCourse({
      courseName: 'Assigned Analytics',
      courseCode: 'DASH101',
      academicYear: '2026/2027',
      semester: 1,
    });
    const otherCourse = await createCourse({
      courseName: 'Unassigned Analytics',
      courseCode: 'DASH202',
      academicYear: '2026/2027',
      semester: 2,
    });
    await appointRepresentative(repAccount.id, [firstCourse]);
    await enrollTestStudent(studentAccount.id, firstCourse);

    await withOwner(async (tx) => {
      await tx.query(
        `INSERT INTO public.materials
           (title, course_id, academic_year, semester, storage_path,
            original_filename, file_type, file_size, uploaded_by, status)
         VALUES
           ('Visible slides', $1, '2026/2027', 1, 'materials/visible.pdf',
            'visible.pdf', 'pdf', 100, $2, 'approved'),
           ('Other slides', $3, '2026/2027', 2, 'materials/other.pdf',
            'other.pdf', 'pdf', 100, $2, 'approved')`,
        [firstCourse, repAccount.id, otherCourse],
      );
      await tx.query(
        `INSERT INTO public.assignments
           (course_id, title, instructions, assigned_on, due_on, status,
            created_by, published_at)
         VALUES ($1, 'Visible assignment', 'Instructions', current_date,
                 current_date + 7, 'published', $2, now())`,
        [firstCourse, repAccount.id],
      );
      const session = await tx.query<{ id: string }>(
        `INSERT INTO public.attendance_sessions
           (course_id, created_by, session_date, start_time, status)
         VALUES ($1, $2, current_date, '10:00', 'finalized')
         RETURNING id`,
        [firstCourse, repAccount.id],
      );
      await tx.query(
        `INSERT INTO public.attendance_records (session_id, student_id, status)
         VALUES ($1, $2, 'present')`,
        [session.rows[0].id, studentAccount.id],
      );
      const draft = await tx.query<{ id: string }>(
        `INSERT INTO public.attendance_sessions
           (course_id, created_by, session_date, start_time, status)
         VALUES ($1, $2, current_date, '11:00', 'draft')
         RETURNING id`,
        [firstCourse, repAccount.id],
      );
      await tx.query(
        `INSERT INTO public.attendance_records (session_id, student_id, status)
         VALUES ($1, $2, 'absent')`,
        [draft.rows[0].id, studentAccount.id],
      );
    });

    const rep = await signIn('REP/DASHBOARD', PASSWORD);
    const student = await signIn('STUDENT/DASHBOARD', PASSWORD);
    const admin = await signIn('ADMIN/DASHBOARD', PASSWORD);
    const [repInsights, studentInsights, adminInsights] = await Promise.all([
      getDashboardInsights(rep),
      getDashboardInsights(student),
      getDashboardInsights(admin),
    ]);

    expect(repInsights.courses.map((course) => course.id)).toEqual([firstCourse]);
    expect(repInsights.courses[0]).toMatchObject({
      students: 1,
      materials: 1,
      assignments: 1,
      finalizedSessions: 1,
      attendanceRate: 100,
    });
    expect(repInsights.attendance).toMatchObject({ present: 1, absent: 0, late: 0, rate: 100 });
    expect(studentInsights.courses.map((course) => course.id)).toEqual([firstCourse]);
    expect(studentInsights.attendance).toMatchObject({ present: 1, absent: 0, late: 0, rate: 100 });
    expect(adminInsights.courses).toHaveLength(2);
    expect(adminInsights.courses.find((course) => course.id === otherCourse)?.materials).toBe(1);
    expect(repInsights.trends.every((point) => point.absent === 0)).toBe(true);
    await expect(getDashboardStorage(student)).rejects.toThrow(
      'Storage analytics are not available for this account.',
    );
  });
});
