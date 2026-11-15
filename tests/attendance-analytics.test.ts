import ExcelJS from 'exceljs';
import { Readable } from 'node:stream';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '@/lib/types';
import { getAttendanceAnalytics } from '@/server/services/attendance-analytics';
import {
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  enrollTestStudent,
  appointRepresentative,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import { createAttendanceSession, updateAttendanceRecords } from '@/server/services/attendance';
import { withActor } from '@/server/db/client';
import { GET as analyticsRoute } from '@/app/api/attendance/analytics/route';
import { GET as historyRoute } from '@/app/api/attendance/analytics/history/route';
import { GET as pdfRoute } from '@/app/api/attendance/analytics/export/pdf/route';
import { GET as excelRoute } from '@/app/api/attendance/analytics/export/excel/route';
import {
  GET as enrollmentRoute,
  POST as createEnrollmentRoute,
} from '@/app/api/admin/attendance/enrollments/route';

const PASSWORD = 'password123';

interface Fixture {
  admin: Actor;
  rep: Actor;
  studentAId: string;
  studentBId: string;
  studentCId: string;
  courseA: string;
  courseB: string;
}

async function fixture(): Promise<Fixture> {
  await createAccount({
    indexNumber: 'ADMIN/ANALYTICS',
    password: PASSWORD,
    displayName: 'Analytics Admin',
    role: 'admin',
  });
  const repAccount = await registerTestStudent({
    indexNumber: 'REP/ANALYTICS',
    password: PASSWORD,
    displayName: 'Analytics Representative',
  });
  const studentA = await registerTestStudent({
    indexNumber: 'STU/ANALYTICS/001',
    password: PASSWORD,
    displayName: 'Student One',
  });
  const studentB = await registerTestStudent({
    indexNumber: 'STU/ANALYTICS/002',
    password: PASSWORD,
    displayName: 'Student Two',
  });
  const studentC = await registerTestStudent({
    indexNumber: 'STU/ANALYTICS/003',
    password: PASSWORD,
    displayName: 'Student Three',
  });
  const courseA = await createCourse({
    courseName: 'Analytics Course One',
    courseCode: 'ANA101',
    academicYear: '2026/2027',
    semester: 1,
  });
  const courseB = await createCourse({
    courseName: 'Analytics Course Two',
    courseCode: 'ANA202',
    academicYear: '2026/2027',
    semester: 2,
  });
  await appointRepresentative(repAccount.id, [courseA]);
  await enrollTestStudent(studentA.id, courseA, '2026-11-11');
  await enrollTestStudent(studentB.id, courseA, '2026-11-10');
  await enrollTestStudent(studentC.id, courseA, '2026-11-10');
  return {
    admin: await signIn('ADMIN/ANALYTICS', PASSWORD),
    rep: await signIn('REP/ANALYTICS', PASSWORD),
    studentAId: studentA.id,
    studentBId: studentB.id,
    studentCId: studentC.id,
    courseA,
    courseB,
  };
}

async function finalizeSession(
  actor: Actor,
  courseId: string,
  sessionDate: string,
  statuses: Array<{ studentId: string; status: 'pending' | 'present' | 'absent' | 'late' }>,
) {
  const session = await createAttendanceSession(actor, {
    courseId,
    sessionDate,
    startTime: '09:00',
  });
  await updateAttendanceRecords(actor, session.id, statuses, true);
  return session;
}

describe('attendance analytics', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  it('uses enrollment dates and only marked records in finalized sessions', async () => {
    const data = await fixture();
    await finalizeSession(data.rep, data.courseA, '2026-11-10', [
      { studentId: data.studentBId, status: 'absent' },
    ]);
    await finalizeSession(data.rep, data.courseA, '2026-11-12', [
      { studentId: data.studentAId, status: 'late' },
      { studentId: data.studentBId, status: 'present' },
    ]);
    await createAttendanceSession(data.rep, {
      courseId: data.courseA,
      sessionDate: '2026-11-13',
      startTime: '09:00',
    });

    const analytics = await getAttendanceAnalytics(data.admin);
    expect(analytics.summary.totalStudents).toBe(3);
    expect(analytics.summary.totalFinalizedSessions).toBe(2);
    expect(analytics.summary.lowAttendanceStudents).toBe(1);
    expect(analytics.courses[0].enrolledStudents).toBe(3);
    expect(analytics.courses[0].averageAttendancePercentage).toBe(75);
    expect(analytics.students.find((student) => student.studentId === data.studentAId)).toMatchObject({
      presentSessions: 0,
      lateSessions: 1,
      markedSessions: 1,
      attendancePercentage: 100,
    });
    expect(analytics.students.find((student) => student.studentId === data.studentBId)).toMatchObject({
      presentSessions: 1,
      absentSessions: 1,
      markedSessions: 2,
      attendancePercentage: 50,
    });
    expect(analytics.students.find((student) => student.studentId === data.studentCId)).toMatchObject({
      markedSessions: 0,
      attendancePercentage: null,
    });
    expect(analytics.monthlyTrends).toMatchObject([
      {
        month: '2026-11',
        finalizedSessions: 2,
        presentRecords: 1,
        absentRecords: 1,
        lateRecords: 1,
      },
    ]);
  });

  it('filters by course, academic period, threshold and dates', async () => {
    const data = await fixture();
    await finalizeSession(data.rep, data.courseA, '2026-11-10', [
      { studentId: data.studentBId, status: 'absent' },
    ]);
    await finalizeSession(data.rep, data.courseA, '2026-11-12', [
      { studentId: data.studentAId, status: 'present' },
      { studentId: data.studentBId, status: 'present' },
    ]);

    const analytics = await getAttendanceAnalytics(data.rep, {
      courseId: data.courseA,
      academicYear: '2026/2027',
      semester: 1,
      startDate: '2026-11-11',
      threshold: 80,
    });
    expect(analytics.courses).toHaveLength(1);
    expect(analytics.summary.totalFinalizedSessions).toBe(1);
    expect(analytics.summary.lowAttendanceStudents).toBe(0);
    expect(analytics.students.every((student) => student.finalizedSessions === 1)).toBe(true);
  });

  it('blocks students and representatives from unassigned course analytics', async () => {
    const data = await fixture();
    await expect(getAttendanceAnalytics(
      { ...data.rep, role: 'student' },
    )).rejects.toMatchObject({ status: 403 });
    await expect(getAttendanceAnalytics(data.rep, { courseId: data.courseB }))
      .rejects.toMatchObject({ status: 403 });

    await signIn('STU/ANALYTICS/001', PASSWORD);
    const response = await analyticsRoute(new Request('http://localhost/api/attendance/analytics'));
    expect(response.status).toBe(403);
  });

  it('enforces enrollment roster visibility and writes through RLS', async () => {
    const data = await fixture();
    const repRows = await withActor(data.rep.id, async (tx) =>
      tx.query<{ id: string }>(
        'SELECT id FROM public.course_enrollments WHERE course_id = $1',
        [data.courseB],
      ),
    );
    expect(repRows.rows).toHaveLength(0);

    await expect(withActor(data.rep.id, async (tx) =>
      tx.query(
        `INSERT INTO public.course_enrollments (course_id, student_id, enrolled_on)
         VALUES ($1, $2, current_date)`,
        [data.courseB, data.studentAId],
      ),
    )).rejects.toThrow();

    const studentRows = await withActor(data.studentAId, async (tx) =>
      tx.query<{ student_id: string }>(
        'SELECT student_id FROM public.course_enrollments',
      ),
    );
    expect(studentRows.rows).toEqual([{ student_id: data.studentAId }]);

    const otherCourseSession = await createAttendanceSession(data.admin, {
      courseId: data.courseB,
      sessionDate: '2026-11-15',
      startTime: '10:00',
    });
    await expect(withActor(data.rep.id, async (tx) =>
      tx.query(
        'SELECT public.sync_attendance_session_students($1)',
        [otherCourseSession.id],
      ),
    )).rejects.toThrow('you cannot manage attendance for that course');
    await expect(withActor(data.admin.id, async (tx) =>
      tx.query(
        `INSERT INTO public.attendance_records (session_id, student_id, status)
         VALUES ($1, $2, 'present')`,
        [otherCourseSession.id, data.studentAId],
      ),
    )).rejects.toThrow('student is not enrolled in this course on the session date');
  });

  it('rejects invalid date ranges', async () => {
    const data = await fixture();
    await expect(getAttendanceAnalytics(data.admin, {
      startDate: '2026-12-01',
      endDate: '2026-11-01',
    })).rejects.toMatchObject({ status: 400 });
  });

  it('returns detailed history only to managers of the selected course', async () => {
    const data = await fixture();
    await finalizeSession(data.rep, data.courseA, '2026-11-12', [
      { studentId: data.studentAId, status: 'present' },
    ]);

    const response = await historyRoute(new Request(
      `http://localhost/api/attendance/analytics/history?studentId=${data.studentAId}&courseId=${data.courseA}`,
    ));
    expect(response.status).toBe(200);
    expect((await response.json()).history).toHaveLength(1);

    const forbiddenResponse = await historyRoute(new Request(
      `http://localhost/api/attendance/analytics/history?studentId=${data.studentAId}&courseId=${data.courseB}`,
    ));
    expect(forbiddenResponse.status).toBe(403);
  });

  it('generates protected PDF and four-sheet Excel reports', async () => {
    const data = await fixture();
    await finalizeSession(data.rep, data.courseA, '2026-11-12', [
      { studentId: data.studentAId, status: 'late' },
    ]);
    await signIn('ADMIN/ANALYTICS', PASSWORD);

    const pdf = await pdfRoute(new Request('http://localhost/api/attendance/analytics/export/pdf'));
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');

    const excel = await excelRoute(new Request('http://localhost/api/attendance/analytics/export/excel'));
    expect(excel.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    const workbookBytes = Buffer.from(await excel.arrayBuffer());
    await workbook.xlsx.read(Readable.from([workbookBytes]));
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      'Overview',
      'Student Attendance',
      'Monthly Trends',
      'Low Attendance',
    ]);
  });

  it('restricts enrollment management to administrators and creates dated enrollments', async () => {
    const data = await fixture();
    const route = await enrollmentRoute(new Request(
      `http://localhost/api/admin/attendance/enrollments?courseId=${data.courseA}&q=Analytics`,
    ));
    expect(route.status).toBe(403);

    await signIn('ADMIN/ANALYTICS', PASSWORD);
    const response = await createEnrollmentRoute(new Request(
      'http://localhost/api/admin/attendance/enrollments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courseId: data.courseB,
          studentId: data.studentAId,
          enrolledOn: '2026-11-14',
        }),
      },
    ));
    expect(response.status).toBe(201);
  });
});
