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
import { withActor, withOwner } from '@/server/db/client';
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
import { PATCH as updateAccountRoute } from '@/app/api/admin/profiles/[id]/route';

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

  /* ---------------------------------------------------------------------- */
  /* Hardening regressions                                                  */
  /* ---------------------------------------------------------------------- */

  it('does not expose password hashes or other accounts to a Course Rep', async () => {
    const f = await fixture();

    const rows = await withActor(f.repId, async (tx) => {
      const res = await tx.query<{ id: string; password_hash: string }>(
        'SELECT id, password_hash FROM public.profiles',
      );
      return res.rows;
    });

    // The representative sees their own row and nothing else.
    expect(rows.map((row) => row.id)).toEqual([f.repId]);

    const other = await withActor(f.repId, async (tx) => {
      const res = await tx.query('SELECT id FROM public.profiles WHERE id = $1', [f.studentAId]);
      return res.rows;
    });
    expect(other).toHaveLength(0);

    // The scoped directory still gives the rep exactly what marking needs.
    const directory = await withActor(f.repId, async (tx) => {
      const res = await tx.query<{ index_number: string }>(
        'SELECT index_number FROM public.attendance_student_directory()',
      );
      return res.rows.map((row) => row.index_number);
    });
    expect(directory).toContain('STU/2021/001');
    expect(directory).toContain('STU/2021/002');
    expect(directory).not.toContain('ADMIN/ATTENDANCE');
  });

  it('refuses student and unrelated-representative calls to the seeding function', async () => {
    const f = await fixture();

    await signIn('ADMIN/ATTENDANCE', PASSWORD);
    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseB,
        sessionDate: '2026-11-16',
        startTime: '09:00',
        topic: 'Course B session',
      }),
    );
    const { session } = await createRes.json();

    await expect(
      withActor(f.studentAId, (tx) =>
        tx.query('SELECT public.sync_attendance_session_students($1)', [session.id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    // The rep manages course A, not course B.
    await expect(
      withActor(f.repId, (tx) =>
        tx.query('SELECT public.sync_attendance_session_students($1)', [session.id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('hides a session from a student who has no record in it', async () => {
    const f = await fixture();

    // Manual sessions seed enrolled students, so put both students on this
    // course before removing one of the seeded records below.
    await enrollTestStudent(f.studentAId, f.courseB);
    await enrollTestStudent(f.studentBId, f.courseB);

    await signIn('ADMIN/ATTENDANCE', PASSWORD);
    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseB,
        sessionDate: '2026-11-17',
        startTime: '11:00',
        topic: 'Unseen session',
      }),
    );
    const { session } = await createRes.json();

    // Remove student A's seeded record. Both students remain on the roster,
    // but student A is no longer part of this session.
    await withActor(f.adminId, (tx) =>
      tx.query(
        'DELETE FROM public.attendance_records WHERE session_id = $1 AND student_id = $2',
        [session.id, f.studentAId],
      ),
    );

    await signIn('STU/2021/001', PASSWORD);
    const listRes = await listSessionsRoute(
      new Request('http://localhost/api/attendance/sessions'),
    );
    const listData = await listRes.json();
    expect(listData.sessions.some((item: any) => item.id === session.id)).toBe(false);

    const getRes = await getSessionRoute(
      new Request(`http://localhost/api/attendance/sessions/${session.id}`),
      sessionParams(session.id),
    );
    expect(getRes.status).toBe(404);

    // A classmate who does have a record still sees it.
    await signIn('STU/2021/002', PASSWORD);
    const visibleRes = await getSessionRoute(
      new Request(`http://localhost/api/attendance/sessions/${session.id}`),
      sessionParams(session.id),
    );
    expect(visibleRes.status).toBe(200);
  });

  it('does not let a representative bypass the duplicate-session rule', async () => {
    const f = await fixture();
    await signIn('REP/2021/001', PASSWORD);

    const first = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-18',
        startTime: '10:00',
        topic: 'First',
      }),
    );
    expect(first.status).toBe(201);

    const second = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-18',
        startTime: '10:00',
        topic: 'Second',
        allowDuplicate: true,
      }),
    );
    expect(second.status).toBe(409);

    // The guard trigger enforces the same rule even if the service is bypassed.
    await expect(
      withActor(f.repId, (tx) =>
        tx.query(
          `INSERT INTO public.attendance_sessions
             (course_id, created_by, session_date, start_time, topic)
           VALUES ($1, $2, $3, $4, $5)`,
          [f.courseA, f.repId, '2026-11-18', '10:00:00', 'Trigger bypass'],
        ),
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('automatically marks pending students absent when finalized', async () => {
    const f = await fixture();
    await signIn('REP/2021/001', PASSWORD);

    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-19',
        startTime: '09:00',
        topic: 'Pending finalize',
      }),
    );
    const { session } = await createRes.json();

    const updateRes = await updateRecordsRoute(
      jsonRequest(
        `http://localhost/api/attendance/sessions/${session.id}/records`,
        {
          records: [{ studentId: f.studentAId, status: 'present' }],
          finalize: true,
        },
      ),
      sessionParams(session.id),
    );
    expect(updateRes.status).toBe(200);
    const updateData = await updateRes.json();
    expect(updateData.summary).toMatchObject({
      presentCount: 1,
      absentCount: 1,
      autoAbsentCount: 1,
      alreadyFinalized: false,
    });

    const getRes = await getSessionRoute(
      new Request(`http://localhost/api/attendance/sessions/${session.id}`),
      sessionParams(session.id),
    );
    const getData = await getRes.json();
    expect(getData.session.status).toBe('finalized');

    const unmarked = getData.session.records.find(
      (record: any) => record.studentId === f.studentBId,
    );
    expect(unmarked.status).toBe('absent');
    expect(unmarked.markedBy).toBeTruthy();
    expect(unmarked.markedAt).toBeTruthy();
  });

  it('excludes pending records from the percentage and clears their markers', async () => {
    const f = await fixture();
    await signIn('REP/2021/001', PASSWORD);

    // First finalized session: A present.
    const s1Res = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-20',
        startTime: '09:00',
        topic: 'Session one',
      }),
    );
    const s1 = (await s1Res.json()).session;
    await updateRecordsRoute(
      jsonRequest(
        `http://localhost/api/attendance/sessions/${s1.id}/records`,
        {
          records: [
            { studentId: f.studentAId, status: 'present' },
            { studentId: f.studentBId, status: 'present' },
          ],
          finalize: true,
        },
      ),
      sessionParams(s1.id),
    );

    // Second finalized session, then A's record is returned to pending.
    const s2Res = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-21',
        startTime: '09:00',
        topic: 'Session two',
      }),
    );
    const s2 = (await s2Res.json()).session;
    await updateRecordsRoute(
      jsonRequest(
        `http://localhost/api/attendance/sessions/${s2.id}/records`,
        {
          records: [
            { studentId: f.studentAId, status: 'present' },
            { studentId: f.studentBId, status: 'present' },
          ],
          finalize: true,
        },
      ),
      sessionParams(s2.id),
    );

    const pendingRes = await updateRecordsRoute(
      jsonRequest(
        `http://localhost/api/attendance/sessions/${s2.id}/records`,
        {
          records: [{ studentId: f.studentAId, status: 'pending' }],
          reason: 'Marking this record as unmarked after a data-entry error.',
        },
      ),
      sessionParams(s2.id),
    );
    expect(pendingRes.status).toBe(200);

    await signIn('STU/2021/001', PASSWORD);
    const studentRes = await getStudentAttendanceRoute(
      new Request('http://localhost/api/attendance/student'),
    );
    const studentData = await studentRes.json();

    // Both sessions are still finalized, but the pending record is excluded
    // from the calculation: 1 present out of 1 marked record = 100%.
    expect(studentData.stats.totalFinalizedSessions).toBe(2);
    expect(studentData.stats.presentCount).toBe(1);
    expect(studentData.stats.absentCount).toBe(0);
    expect(studentData.stats.attendancePercentage).toBe(100);

    const pendingItem = studentData.history.find((item: any) => item.sessionId === s2.id);
    expect(pendingItem.status).toBe('pending');
    expect(pendingItem.markedAt).toBeNull();
  });

  it('lets an admin separate their sign-in index and frees the old index for a student account', async () => {
    const admin = await createAccount({
      indexNumber: 'ADMIN/REAL',
      password: PASSWORD,
      displayName: 'Dual Identity Admin',
      role: 'admin',
    });

    // The admin's real index is on the approved list and currently claimed by
    // the admin account, exactly as it would be after a normal registration.
    const approvedId = await withOwner(async (tx) => {
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO public.approved_students (index_number, full_name, approved, claimed_at)
         VALUES ('ADMIN/REAL', 'Dual Identity Admin', true, now())
         RETURNING id`,
      );
      await tx.query('UPDATE public.profiles SET approved_student_id = $1 WHERE id = $2', [
        inserted.rows[0].id,
        admin.id,
      ]);
      return inserted.rows[0].id;
    });

    await signIn('ADMIN/REAL', PASSWORD);
    const patchRes = await updateAccountRoute(
      jsonRequest(
        `http://localhost/api/admin/profiles/${admin.id}`,
        { indexNumber: 'ADMIN/SIGNIN' },
        'PATCH',
      ),
      sessionParams(admin.id),
    );
    expect(patchRes.status).toBe(200);

    const released = await withOwner(async (tx) => {
      const res = await tx.query<{ claimed_at: unknown; approved_student_id: string | null }>(
        `SELECT a.claimed_at, p.approved_student_id
           FROM public.approved_students a
           LEFT JOIN public.profiles p ON p.id = $1
          WHERE a.id = $2`,
        [admin.id, approvedId],
      );
      return res.rows[0];
    });
    expect(released.claimed_at).toBeNull();
    expect(released.approved_student_id).toBeNull();

    // The real holder can now register a separate student account.
    const student = await registerTestStudent({
      indexNumber: 'ADMIN/REAL',
      displayName: 'Student Identity',
      email: 'student.identity@example.test',
    });
    expect(student.id).not.toBe(admin.id);

    // Both identities work with their own passwords and roles.
    const adminActor = await signIn('ADMIN/SIGNIN', PASSWORD);
    expect(adminActor.role).toBe('admin');
    const studentActor = await signIn('ADMIN/REAL', 'password123');
    expect(studentActor.role).toBe('student');
  });

  it('does not let a non-admin change an index number', async () => {
    const f = await fixture();
    await signIn('STU/2021/001', PASSWORD);

    const res = await updateAccountRoute(
      jsonRequest(
        `http://localhost/api/admin/profiles/${f.studentAId}`,
        { indexNumber: 'HACKED/001' },
        'PATCH',
      ),
      sessionParams(f.studentAId),
    );
    expect(res.status).toBe(403);

    const unchanged = await withOwner(async (tx) => {
      const result = await tx.query<{ index_number: string }>(
        'SELECT index_number FROM public.profiles WHERE id = $1',
        [f.studentAId],
      );
      return result.rows[0]?.index_number;
    });
    expect(unchanged).toBe('STU/2021/001');
  });
});
