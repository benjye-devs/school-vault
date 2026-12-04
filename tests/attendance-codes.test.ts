import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '@/lib/types';
import { withOwner } from '@/server/db/client';
import {
  getAttendanceCodeStatus,
  manageAttendanceCode,
  submitAttendanceCode,
} from '@/server/services/attendance-codes';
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
import { POST as createSessionRoute } from '@/app/api/attendance/sessions/route';
import {
  GET as getCodeStatusRoute,
  POST as manageCodeRoute,
} from '@/app/api/attendance/sessions/[id]/code/route';
import { POST as checkInRoute } from '@/app/api/attendance/check-in/route';
import { GET as activeSessionsRoute } from '@/app/api/attendance/check-in/sessions/route';
import { POST as updateRecordsRoute } from '@/app/api/attendance/sessions/[id]/records/route';

const PASSWORD = 'password123';
let sessionSequence = 0;

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function routeParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

interface Fixture {
  admin: Actor;
  rep: Actor;
  studentA: Actor;
  studentB: Actor;
  outsider: Actor;
  course: string;
  otherCourse: string;
}

async function fixture(): Promise<Fixture> {
  const adminAccount = await createAccount({
    indexNumber: 'ADMIN/CODE',
    password: PASSWORD,
    displayName: 'Code Admin',
    role: 'admin',
  });
  const repAccount = await registerTestStudent({
    indexNumber: 'REP/CODE',
    password: PASSWORD,
    displayName: 'Code Representative',
  });
  const studentAAccount = await registerTestStudent({
    indexNumber: 'STUDENT/CODE/A',
    password: PASSWORD,
    displayName: 'Check-in Student A',
  });
  const studentBAccount = await registerTestStudent({
    indexNumber: 'STUDENT/CODE/B',
    password: PASSWORD,
    displayName: 'Check-in Student B',
  });
  const outsiderAccount = await registerTestStudent({
    indexNumber: 'STUDENT/CODE/OUT',
    password: PASSWORD,
    displayName: 'Unenrolled Student',
  });
  const course = await createCourse({ courseName: 'Code Check-In', courseCode: 'CODE101' });
  const otherCourse = await createCourse({ courseName: 'Other Course', courseCode: 'CODE202' });
  await Promise.all([
    enrollTestStudent(studentAAccount.id, course),
    enrollTestStudent(studentBAccount.id, course),
  ]);
  await appointRepresentative(repAccount.id, [course], adminAccount.id);

  const admin = await signIn('ADMIN/CODE', PASSWORD);
  const rep = await signIn('REP/CODE', PASSWORD);
  const studentA = await signIn('STUDENT/CODE/A', PASSWORD);
  const studentB = await signIn('STUDENT/CODE/B', PASSWORD);
  const outsider = await signIn('STUDENT/CODE/OUT', PASSWORD);
  return { admin, rep, studentA, studentB, outsider, course, otherCourse };
}

async function createCodeSession(
  actor: Actor,
  courseId: string,
  options: { durationMinutes?: number; lateMinutes?: number } = {},
): Promise<{ id: string; code: string }> {
  const response = await createSessionRoute(jsonRequest(
    'http://localhost/api/attendance/sessions',
    {
      courseId,
      sessionDate: '2026-11-15',
      startTime: `10:${String(sessionSequence++).padStart(2, '0')}`,
      topic: 'Code-based lecture',
      location: { latitude: 0, longitude: 0, accuracyMeters: 5 },
      codeCheckIn: {
        durationMinutes: options.durationMinutes ?? 10,
        lateMinutes: options.lateMinutes ?? 0,
      },
    },
  ));
  expect(response.status).toBe(201);
  const data = await response.json();
  return { id: data.session.id, code: data.session.checkInCode };
}

describe('Time-limited attendance codes', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    sessionSequence = 0;
  });

  it('stores only a salted hash and records the enrolled student check-in timestamp', async () => {
    const data = await fixture();
    await signIn('REP/CODE', PASSWORD);
    const created = await createCodeSession(data.rep, data.course);
    expect(created.code).toMatch(/^[A-HJ-NP-Z2-9]{6}-[A-HJ-NP-Z2-9]{6}$/);

    const stored = await withOwner(async (tx) => {
      const result = await tx.query<{
        attendance_code_hash: string;
        attendance_code_salt: string;
        attendance_code_created_by: string;
      }>(
        `SELECT attendance_code_hash, attendance_code_salt, attendance_code_created_by
           FROM public.attendance_sessions WHERE id = $1`,
        [created.id],
      );
      return result.rows[0];
    });
    expect(stored.attendance_code_hash).not.toContain(created.code);
    expect(stored.attendance_code_salt).toMatch(/^[0-9a-f]{32}$/);
    expect(stored.attendance_code_created_by).toBe(data.rep.id);
    const statusResponse = await getCodeStatusRoute(
      new Request(`http://localhost/api/attendance/sessions/${created.id}/code`),
      routeParams(created.id),
    );
    const statusData = await statusResponse.json();
    expect(statusData.status.status).toBe('active');
    expect(statusData).not.toHaveProperty('code');

    await signIn('STUDENT/CODE/A', PASSWORD);
    const activeResponse = await activeSessionsRoute();
    const activeData = await activeResponse.json();
    expect(activeResponse.status).toBe(200);
    expect(activeData.sessions).toHaveLength(1);
    expect(activeData.sessions[0].id).toBe(created.id);
    expect(activeData.sessions[0]).not.toHaveProperty('code');

    await signIn('STUDENT/CODE/OUT', PASSWORD);
    const outsiderSessions = await activeSessionsRoute();
    const outsiderData = await outsiderSessions.json();
    expect(outsiderData.sessions).toHaveLength(0);

    await signIn('STUDENT/CODE/A', PASSWORD);
    const submitResponse = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: created.id, code: created.code, location: { latitude: 0, longitude: 0, accuracyMeters: 5 } },
    ));
    const submitData = await submitResponse.json();
    expect(submitResponse.status).toBe(200);
    expect(submitData.status).toBe('present');
    expect(submitData.markedAt).toBeTruthy();

    const record = await withOwner(async (tx) => {
      const result = await tx.query<{ status: string; marked_at: Date; marked_by: string }>(
        `SELECT status, marked_at, marked_by
           FROM public.attendance_records
          WHERE session_id = $1 AND student_id = $2`,
        [created.id, data.studentA.id],
      );
      return result.rows[0];
    });
    expect(record.status).toBe('present');
    expect(record.marked_by).toBe(data.studentA.id);
    expect(record.marked_at).toBeInstanceOf(Date);
  });

  it('rejects incorrect and duplicate submissions, and preserves existing check-ins on code replacement', async () => {
    const data = await fixture();
    await signIn('REP/CODE', PASSWORD);
    const created = await createCodeSession(data.rep, data.course);
    await signIn('STUDENT/CODE/A', PASSWORD);

    const wrong = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: created.id, code: 'AAAAAAAAAAAA', location: { latitude: 0, longitude: 0, accuracyMeters: 5 } },
    ));
    expect(wrong.status).toBe(400);

    const first = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: created.id, code: created.code, location: { latitude: 0, longitude: 0, accuracyMeters: 5 } },
    ));
    expect(first.status).toBe(200);

    const duplicate = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: created.id, code: created.code, location: { latitude: 0, longitude: 0, accuracyMeters: 5 } },
    ));
    expect(duplicate.status).toBe(409);

    await signIn('REP/CODE', PASSWORD);
    const replacementResponse = await manageCodeRoute(jsonRequest(
      `http://localhost/api/attendance/sessions/${created.id}/code`,
      { action: 'generate', durationMinutes: 15, lateMinutes: 0 },
    ), routeParams(created.id));
    const replacement = await replacementResponse.json();
    expect(replacementResponse.status).toBe(200);
    expect(replacement.code).not.toBe(created.code);

    await signIn('STUDENT/CODE/B', PASSWORD);
    const oldCode = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: created.id, code: created.code, location: { latitude: 0, longitude: 0, accuracyMeters: 5 } },
    ));
    expect(oldCode.status).toBe(400);
    const newCode = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: created.id, code: replacement.code, location: { latitude: 0, longitude: 0, accuracyMeters: 5 } },
    ));
    expect(newCode.status).toBe(200);

    const recordCount = await withOwner(async (tx) => {
      const result = await tx.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM public.attendance_records
          WHERE session_id = $1 AND status = 'present'`,
        [created.id],
      );
      return result.rows[0].count;
    });
    expect(recordCount).toBe(2);
  });

  it('enforces expiry, late grace periods, revocation, and finalization', async () => {
    const data = await fixture();
    await signIn('REP/CODE', PASSWORD);
    const lateSession = await createCodeSession(data.rep, data.course, {
      durationMinutes: 5,
      lateMinutes: 10,
    });
    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.attendance_sessions
            SET attendance_code_expires_at = now() - interval '1 minute',
                attendance_late_deadline = now() + interval '10 minutes'
          WHERE id = $1`,
        [lateSession.id],
      );
    });
    await signIn('STUDENT/CODE/A', PASSWORD);
    const lateResponse = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: lateSession.id, code: lateSession.code, location: { latitude: 0, longitude: 0, accuracyMeters: 5 } },
    ));
    expect(lateResponse.status).toBe(200);
    expect((await lateResponse.json()).status).toBe('late');

    await signIn('REP/CODE', PASSWORD);
    const finalizeLateSession = await updateRecordsRoute(jsonRequest(
      `http://localhost/api/attendance/sessions/${lateSession.id}/records`,
      { records: [], finalize: true },
    ), routeParams(lateSession.id));
    expect(finalizeLateSession.status).toBe(200);
    const finalizedStatuses = await withOwner(async (tx) => {
      const result = await tx.query<{ student_id: string; status: string }>(
        `SELECT student_id, status FROM public.attendance_records
          WHERE session_id = $1`,
        [lateSession.id],
      );
      return new Map(result.rows.map((row) => [row.student_id, row.status]));
    });
    expect(finalizedStatuses.get(data.studentA.id)).toBe('late');
    expect(finalizedStatuses.get(data.studentB.id)).toBe('absent');

    const revokedSession = await createCodeSession(data.rep, data.course);
    const revokeResponse = await manageCodeRoute(jsonRequest(
      `http://localhost/api/attendance/sessions/${revokedSession.id}/code`,
      { action: 'revoke' },
    ), routeParams(revokedSession.id));
    expect(revokeResponse.status).toBe(200);
    expect((await revokeResponse.json()).status.status).toBe('revoked');
    await signIn('STUDENT/CODE/B', PASSWORD);
    const revoked = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: revokedSession.id, code: revokedSession.code },
    ));
    expect(revoked.status).toBe(400);

    await signIn('REP/CODE', PASSWORD);
    const expiresDuringSubmit = await createCodeSession(data.rep, data.course, {
      durationMinutes: 5,
    });
    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.attendance_sessions
            SET attendance_code_expires_at = clock_timestamp() + interval '1 millisecond'
          WHERE id = $1`,
        [expiresDuringSubmit.id],
      );
    });
    await signIn('STUDENT/CODE/A', PASSWORD);
    const racingExpiry = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: expiresDuringSubmit.id, code: expiresDuringSubmit.code },
    ));
    expect(racingExpiry.status).toBe(400);

    await signIn('REP/CODE', PASSWORD);
    const expiredSession = await createCodeSession(data.rep, data.course, {
      durationMinutes: 5,
    });
    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.attendance_sessions
            SET attendance_code_expires_at = now() - interval '1 minute'
          WHERE id = $1`,
        [expiredSession.id],
      );
    });
    await signIn('STUDENT/CODE/A', PASSWORD);
    const expired = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: expiredSession.id, code: expiredSession.code },
    ));
    expect(expired.status).toBe(400);

    await signIn('REP/CODE', PASSWORD);
    const finalizedSession = await createCodeSession(data.rep, data.course);
    await signIn('REP/CODE', PASSWORD);
    const finalization = await updateRecordsRoute(jsonRequest(
      `http://localhost/api/attendance/sessions/${finalizedSession.id}/records`,
      { records: [], finalize: true },
    ), routeParams(finalizedSession.id));
    expect(finalization.status).toBe(200);
    await signIn('STUDENT/CODE/A', PASSWORD);
    const finalized = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: finalizedSession.id, code: finalizedSession.code, location: { latitude: 0, longitude: 0, accuracyMeters: 5 } },
    ));
    expect(finalized.status).toBe(409);
  });

  it('allows any approved student to check in while preserving representative assignment', async () => {
    const data = await fixture();
    await signIn('REP/CODE', PASSWORD);
    const deniedSession = await createSessionRoute(jsonRequest(
      'http://localhost/api/attendance/sessions',
      {
        courseId: data.otherCourse,
        sessionDate: '2026-11-15',
        startTime: '11:00',
        codeCheckIn: { durationMinutes: 10, lateMinutes: 0 },
      },
    ));
    expect(deniedSession.status).toBe(403);

    await signIn('ADMIN/CODE', PASSWORD);
    const adminSession = await createCodeSession(data.admin, data.otherCourse);
    const status = await getAttendanceCodeStatus(data.admin, adminSession.id);
    expect(status.status).toBe('active');

    await signIn('REP/CODE', PASSWORD);
    const unauthorizedStatus = await getCodeStatusRoute(
      new Request(`http://localhost/api/attendance/sessions/${adminSession.id}/code`),
      routeParams(adminSession.id),
    );
    expect(unauthorizedStatus.status).toBe(404);

    await signIn('STUDENT/CODE/OUT', PASSWORD);
    const outsiderSessions = await activeSessionsRoute();
    const outsiderData = await outsiderSessions.json();
    expect(outsiderData.sessions).toHaveLength(0);

    await registerTestStudent({
      indexNumber: 'STUDENT/CODE/PENDING',
      password: PASSWORD,
      displayName: 'Pending Student',
      approve: false,
    });
    await signIn('STUDENT/CODE/PENDING', PASSWORD);
    const pendingSessions = await activeSessionsRoute();
    expect(pendingSessions.status).toBe(403);
    const pendingCheckIn = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: adminSession.id, code: adminSession.code, location: { latitude: 0, longitude: 0, accuracyMeters: 5 } },
    ));
    expect(pendingCheckIn.status).toBe(403);

    await signIn('REP/CODE', PASSWORD);
    const concurrentSession = await createCodeSession(data.rep, data.course);
    const results = await Promise.all([
      submitAttendanceCode(data.studentA, concurrentSession.id, concurrentSession.code, { latitude: 0, longitude: 0, accuracyMeters: 5 }),
      submitAttendanceCode(data.studentB, concurrentSession.id, concurrentSession.code, { latitude: 0, longitude: 0, accuracyMeters: 5 }),
    ]);
    expect(results.map((result) => result.status)).toEqual(['present', 'present']);
  });

  it('requires and audits a reason when a representative corrects a marked status', async () => {
    const data = await fixture();
    await signIn('REP/CODE', PASSWORD);
    const created = await createCodeSession(data.rep, data.course);
    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.attendance_records
            SET status = 'present', marked_by = $3, marked_at = now()
          WHERE session_id = $1 AND student_id = $2`,
        [created.id, data.studentA.id, data.rep.id],
      );
    });

    await signIn('REP/CODE', PASSWORD);
    const noReason = await updateRecordsRoute(jsonRequest(
      `http://localhost/api/attendance/sessions/${created.id}/records`,
      { records: [{ studentId: data.studentA.id, status: 'absent' }] },
    ), routeParams(created.id));
    expect(noReason.status).toBe(400);

    const corrected = await updateRecordsRoute(jsonRequest(
      `http://localhost/api/attendance/sessions/${created.id}/records`,
      {
        records: [{ studentId: data.studentA.id, status: 'absent' }],
        reason: 'Student was mistakenly marked present.',
      },
    ), routeParams(created.id));
    expect(corrected.status).toBe(200);

    const audit = await withOwner(async (tx) => {
      const result = await tx.query<{ details: { correctionReason: string } }>(
        `SELECT details FROM public.audit_logs
          WHERE action = 'attendance.records_updated'
          ORDER BY created_at DESC LIMIT 1`,
      );
      return result.rows[0].details;
    });
    expect(audit.correctionReason).toBe('Student was mistakenly marked present.');
  });
});
