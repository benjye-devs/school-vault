/**
 * Attendance Management System integration tests.
 *
 * Exercises the permission matrix, Row Level Security, guard triggers,
 * session creation, marking, student personal views, and admin overview.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  appointRepresentative,
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  enrollTestStudent,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import {
  GET as listSessionsRoute,
  POST as createSessionRoute,
} from '@/app/api/attendance/sessions/route';
import {
  GET as getSessionRoute,
  DELETE as deleteSessionRoute,
} from '@/app/api/attendance/sessions/[id]/route';
import { POST as updateRecordsRoute } from '@/app/api/attendance/sessions/[id]/records/route';
import { GET as getStudentAttendanceRoute } from '@/app/api/attendance/student/route';
import { GET as getOverviewRoute } from '@/app/api/attendance/overview/route';

const PASSWORD = 'password123';

function jsonRequest(url: string, body: unknown, method = 'POST'): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function sessionParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

interface Fixture {
  adminId: string;
  repId: string;
  studentAId: string;
  studentBId: string;
  courseA: string;
  courseB: string;
}

async function fixture(): Promise<Fixture> {
  const admin = await createAccount({
    indexNumber: 'ADMIN/ATTENDANCE',
    password: PASSWORD,
    displayName: 'Attendance Admin',
    role: 'admin',
  });

  const rep = await registerTestStudent({
    indexNumber: 'REP/2021/001',
    password: PASSWORD,
    displayName: 'Course Rep Alpha',
  });

  const studentA = await registerTestStudent({
    indexNumber: 'STU/2021/001',
    password: PASSWORD,
    displayName: 'Student One',
  });

  const studentB = await registerTestStudent({
    indexNumber: 'STU/2021/002',
    password: PASSWORD,
    displayName: 'Student Two',
  });

  const courseA = await createCourse({
    courseName: 'Data Structures & Algorithms',
    courseCode: 'CSC201',
  });

  const courseB = await createCourse({
    courseName: 'Software Engineering',
    courseCode: 'CSC301',
  });

  await enrollTestStudent(studentA.id, courseA);
  await enrollTestStudent(studentB.id, courseA);

  // Appoint rep for courseA only
  await appointRepresentative(rep.id, [courseA], admin.id);

  return {
    adminId: admin.id,
    repId: rep.id,
    studentAId: studentA.id,
    studentBId: studentB.id,
    courseA,
    courseB,
  };
}

describe('Attendance Management System', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    await signOut();
  });

  it('allows a Course Rep to create an attendance session for their assigned course and seeds students as pending', async () => {
    const f = await fixture();
    await signIn('REP/2021/001', PASSWORD);

    const res = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-15',
        startTime: '10:00',
        topic: 'Binary Search Trees',
      }),
    );

    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.session.topic).toBe('Binary Search Trees');
    expect(data.session.status).toBe('draft');
    expect(data.session.records.length).toBeGreaterThanOrEqual(2);
    // Student records are initialized as pending
    expect(data.session.records.every((r: any) => r.status === 'pending')).toBe(true);
  });

  it('prevents a Course Rep from creating a session for an unassigned course', async () => {
    const f = await fixture();
    await signIn('REP/2021/001', PASSWORD);

    const res = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseB, // Rep is not assigned to courseB
        sessionDate: '2026-11-15',
        startTime: '10:00',
        topic: 'Architecture',
      }),
    );

    expect(res.status).toBe(403);
  });

  it('prevents a Student from creating an attendance session', async () => {
    const f = await fixture();
    await signIn('STU/2021/001', PASSWORD);

    const res = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-15',
        startTime: '10:00',
        topic: 'Unauthorized',
      }),
    );

    expect(res.status).toBe(403);
  });

  it('prevents duplicate attendance sessions for the same course, date, and time for non-admins', async () => {
    const f = await fixture();
    await signIn('REP/2021/001', PASSWORD);

    // First session
    const res1 = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-15',
        startTime: '10:00',
        topic: 'Lecture 1',
      }),
    );
    expect(res1.status).toBe(201);

    // Duplicate session
    const res2 = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-15',
        startTime: '10:00',
        topic: 'Duplicate Lecture',
      }),
    );
    expect(res2.status).toBe(409);
  });

  it('allows a Course Rep to mark students Present, Absent, or Late and finalize the session', async () => {
    const f = await fixture();
    await signIn('REP/2021/001', PASSWORD);

    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-15',
        startTime: '14:00',
        topic: 'Graph Algorithms',
      }),
    );
    const { session } = await createRes.json();

    // Mark student A present, student B late, finalize session
    const updateRes = await updateRecordsRoute(
      jsonRequest(
        `http://localhost/api/attendance/sessions/${session.id}/records`,
        {
          records: [
            { studentId: f.studentAId, status: 'present' },
            { studentId: f.studentBId, status: 'late' },
          ],
          finalize: true,
        },
      ),
      sessionParams(session.id),
    );

    expect(updateRes.status).toBe(200);
    const updateData = await updateRes.json();
    expect(updateData.ok).toBe(true);
    expect(updateData.status).toBe('finalized');

    // Retrieve session and verify records
    const getRes = await getSessionRoute(
      new Request(`http://localhost/api/attendance/sessions/${session.id}`),
      sessionParams(session.id),
    );
    const getData = await getRes.json();
    expect(getData.session.status).toBe('finalized');
    expect(getData.session.presentCount).toBe(1);
    expect(getData.session.lateCount).toBe(1);

    const recA = getData.session.records.find((r: any) => r.studentId === f.studentAId);
    expect(recA.status).toBe('present');
    expect(recA.markedBy).toBe(f.repId);
  });

  it('prevents students from marking, editing, or deleting attendance records', async () => {
    const f = await fixture();

    // Create session as rep
    await signIn('REP/2021/001', PASSWORD);
    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-15',
        startTime: '14:00',
        topic: 'Graph Algorithms',
      }),
    );
    const { session } = await createRes.json();

    // Student attempts to update records
    await signIn('STU/2021/001', PASSWORD);
    const updateRes = await updateRecordsRoute(
      jsonRequest(
        `http://localhost/api/attendance/sessions/${session.id}/records`,
        {
          records: [{ studentId: f.studentAId, status: 'present' }],
        },
      ),
      sessionParams(session.id),
    );
    expect(updateRes.status).toBe(403);

    // Student attempts to delete session
    const deleteRes = await deleteSessionRoute(
      new Request(`http://localhost/api/attendance/sessions/${session.id}`, {
        method: 'DELETE',
      }),
      sessionParams(session.id),
    );
    expect(deleteRes.status).toBe(403);
  });

  it('allows students to view only their own attendance records and calculates percentage accurately', async () => {
    const f = await fixture();

    // Session 1: Student A present, Student B absent -> Finalized
    await signIn('REP/2021/001', PASSWORD);
    const s1Res = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-10',
        startTime: '09:00',
        topic: 'Lesson 1',
      }),
    );
    const s1 = (await s1Res.json()).session;
    await updateRecordsRoute(
      jsonRequest(
        `http://localhost/api/attendance/sessions/${s1.id}/records`,
        {
          records: [
            { studentId: f.studentAId, status: 'present' },
            { studentId: f.studentBId, status: 'absent' },
          ],
          finalize: true,
        },
      ),
      sessionParams(s1.id),
    );

    // Session 2: Student A late, Student B present -> Finalized
    const s2Res = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-12',
        startTime: '09:00',
        topic: 'Lesson 2',
      }),
    );
    const s2 = (await s2Res.json()).session;
    await updateRecordsRoute(
      jsonRequest(
        `http://localhost/api/attendance/sessions/${s2.id}/records`,
        {
          records: [
            { studentId: f.studentAId, status: 'late' },
            { studentId: f.studentBId, status: 'present' },
          ],
          finalize: true,
        },
      ),
      sessionParams(s2.id),
    );

    // Session 3: Draft session (not finalized) -> Unfinalized pending sessions do not count as absences
    await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-14',
        startTime: '09:00',
        topic: 'Lesson 3 (Draft)',
      }),
    );

    // Student A signs in and views personal attendance
    await signIn('STU/2021/001', PASSWORD);
    const studentRes = await getStudentAttendanceRoute(
      new Request('http://localhost/api/attendance/student'),
    );
    expect(studentRes.status).toBe(200);
    const studentData = await studentRes.json();

    // Both Present and Late count as attended; pending and draft records do not count.
    expect(studentData.stats.totalFinalizedSessions).toBe(2);
    expect(studentData.stats.presentCount).toBe(1);
    expect(studentData.stats.lateCount).toBe(1);
    expect(studentData.stats.attendancePercentage).toBe(100);

    // Student cannot view other student's attendance
    const forbiddenRes = await getStudentAttendanceRoute(
      new Request(`http://localhost/api/attendance/student?studentId=${f.studentBId}`),
    );
    expect(forbiddenRes.status).toBe(403);
  });

  it('allows Admin to view attendance across courses and delete sessions', async () => {
    const f = await fixture();

    // Rep creates session for course A
    await signIn('REP/2021/001', PASSWORD);
    const sRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-15',
        startTime: '10:00',
        topic: 'Session A',
      }),
    );
    const session = (await sRes.json()).session;

    // Admin signs in
    await signIn('ADMIN/ATTENDANCE', PASSWORD);

    // Admin overview
    const overviewRes = await getOverviewRoute();
    expect(overviewRes.status).toBe(200);
    const overviewData = await overviewRes.json();
    expect(overviewData.role).toBe('admin');
    expect(overviewData.overview.totalSessions).toBeGreaterThanOrEqual(1);

    // Admin can delete session
    const deleteRes = await deleteSessionRoute(
      new Request(`http://localhost/api/attendance/sessions/${session.id}`, {
        method: 'DELETE',
      }),
      sessionParams(session.id),
    );
    expect(deleteRes.status).toBe(200);

    // Session no longer exists
    const getRes = await getSessionRoute(
      new Request(`http://localhost/api/attendance/sessions/${session.id}`),
      sessionParams(session.id),
    );
    expect(getRes.status).toBe(404);
  });
});
