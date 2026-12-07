/**
 * Automatic ABSENT Marking During Attendance Finalization tests.
 *
 * Covers all finalization invariants: all-present, partial-present (including
 * newly enrolled students without pre-seeded rows), zero-present, idempotency,
 * duplicate prevention, authorization, enrollment scoping, concurrency locking,
 * post-finalization submission blocking, analytics/statistics accuracy, PDF
 * report export, and audit logging.
 */
import { inflateSync } from 'node:zlib';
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
} from './helpers';
import { withOwner } from '@/server/db/client';
import { POST as createSessionRoute } from '@/app/api/attendance/sessions/route';
import { GET as getSessionRoute } from '@/app/api/attendance/sessions/[id]/route';
import { POST as updateRecordsRoute } from '@/app/api/attendance/sessions/[id]/records/route';
import { POST as finalizeSessionRoute } from '@/app/api/attendance/sessions/[id]/finalize/route';
import { POST as manageCodeRoute } from '@/app/api/attendance/sessions/[id]/code/route';
import { POST as qrRoute } from '@/app/api/attendance/sessions/[id]/qr/route';
import { POST as checkInRoute } from '@/app/api/attendance/check-in/route';
import { POST as qrCheckInRoute } from '@/app/api/attendance/qr-check-in/route';
import { GET as getStudentAttendanceRoute } from '@/app/api/attendance/student/route';
import { GET as getOverviewRoute } from '@/app/api/attendance/overview/route';
import { GET as analyticsRoute } from '@/app/api/attendance/analytics/route';
import { GET as pdfRoute } from '@/app/api/attendance/analytics/export/pdf/route';

const PASSWORD = 'password123';
const CLASSROOM = { latitude: 0, longitude: 0, accuracyMeters: 5 };

function jsonRequest(url: string, body?: unknown, method = 'POST'): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function routeParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

function extractPdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)];
  const content = streams
    .map((match) => {
      const bytes = Buffer.from(match[1], 'latin1');
      try {
        return inflateSync(bytes).toString('latin1');
      } catch {
        return bytes.toString('latin1');
      }
    })
    .join('\n');
  return content
    .replace(
      /\[((?:\s*(?:<[0-9A-Fa-f]+>|-?\d+(?:\.\d+)?)\s*)+)\]\s*TJ/g,
      (_match, sequence: string) =>
        [...sequence.matchAll(/<([0-9A-Fa-f]+)>/g)]
          .map(([, hex]) => Buffer.from(hex, 'hex').toString('utf8'))
          .join(''),
    )
    .replace(/<([0-9A-Fa-f]+)>\s*Tj/g, (_match, hex: string) =>
      Buffer.from(hex, 'hex').toString('utf8'),
    );
}

interface Fixture {
  adminId: string;
  repId: string;
  otherRepId: string;
  studentAId: string;
  studentBId: string;
  outsiderId: string;
  courseA: string;
  courseB: string;
}

async function fixture(): Promise<Fixture> {
  const admin = await createAccount({
    indexNumber: 'ADMIN/FINALIZE',
    password: PASSWORD,
    displayName: 'Finalize Admin',
    role: 'admin',
  });
  const rep = await registerTestStudent({
    indexNumber: 'REP/FIN/001',
    password: PASSWORD,
    displayName: 'Rep One',
  });
  const otherRep = await registerTestStudent({
    indexNumber: 'REP/FIN/002',
    password: PASSWORD,
    displayName: 'Rep Two',
  });
  const studentA = await registerTestStudent({
    indexNumber: 'STU/FIN/001',
    password: PASSWORD,
    displayName: 'Alice Present',
  });
  const studentB = await registerTestStudent({
    indexNumber: 'STU/FIN/002',
    password: PASSWORD,
    displayName: 'Bob Absent',
  });
  const outsider = await registerTestStudent({
    indexNumber: 'STU/FIN/003',
    password: PASSWORD,
    displayName: 'Charlie Outsider',
  });

  const courseA = await createCourse({
    courseName: 'Distributed Systems',
    courseCode: 'CSC401',
  });
  const courseB = await createCourse({
    courseName: 'Computer Networks',
    courseCode: 'CSC402',
  });

  await appointRepresentative(rep.id, [courseA], admin.id);
  await appointRepresentative(otherRep.id, [courseB], admin.id);
  await enrollTestStudent(studentA.id, courseA, '2026-01-01');
  await enrollTestStudent(studentB.id, courseA, '2026-01-01');
  await enrollTestStudent(outsider.id, courseB, '2026-01-01');

  return {
    adminId: admin.id,
    repId: rep.id,
    otherRepId: otherRep.id,
    studentAId: studentA.id,
    studentBId: studentB.id,
    outsiderId: outsider.id,
    courseA,
    courseB,
  };
}

describe('Attendance Finalization Auto-Absent Marking', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
  });

  it('finalizes cleanly when all enrolled students are already marked present', async () => {
    const f = await fixture();
    await signIn('REP/FIN/001', PASSWORD);

    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-20',
        startTime: '08:00',
        topic: 'All Present',
      }),
    );
    const { session } = await createRes.json();

    const saveRes = await updateRecordsRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/records`, {
        records: [
          { studentId: f.studentAId, status: 'present' },
          { studentId: f.studentBId, status: 'present' },
        ],
        finalize: true,
      }),
      routeParams(session.id),
    );
    expect(saveRes.status).toBe(200);
    const saveData = await saveRes.json();
    expect(saveData.summary).toEqual({
      alreadyFinalized: false,
      totalEnrolled: 2,
      presentCount: 2,
      lateCount: 0,
      absentCount: 0,
      autoAbsentCount: 0,
    });
  });

  it('preserves PRESENT records and auto-marks missing & pending enrolled students ABSENT', async () => {
    const f = await fixture();
    await signIn('REP/FIN/001', PASSWORD);

    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-21',
        startTime: '09:00',
        topic: 'Partial Present',
      }),
    );
    const { session } = await createRes.json();

    // Enroll a third student after session creation so they have no pending row yet.
    const lateEnrollee = await registerTestStudent({
      indexNumber: 'STU/FIN/004',
      password: PASSWORD,
      displayName: 'Diana LateEnrollee',
    });
    await enrollTestStudent(lateEnrollee.id, f.courseA, '2026-01-01');

    // Mark only studentA present, then finalize via dedicated /finalize endpoint.
    await updateRecordsRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/records`, {
        records: [{ studentId: f.studentAId, status: 'present' }],
      }),
      routeParams(session.id),
    );

    const finRes = await finalizeSessionRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/finalize`),
      routeParams(session.id),
    );
    expect(finRes.status).toBe(200);
    const finData = await finRes.json();
    expect(finData.summary).toEqual({
      alreadyFinalized: false,
      totalEnrolled: 3,
      presentCount: 1,
      lateCount: 0,
      absentCount: 2,
      autoAbsentCount: 2,
    });

    const getRes = await getSessionRoute(
      new Request(`http://localhost/api/attendance/sessions/${session.id}`),
      routeParams(session.id),
    );
    const getData = await getRes.json();
    expect(getData.session.status).toBe('finalized');

    const byStudent = new Map<string, any>(
      getData.session.records.map((r: any) => [r.studentId, r]),
    );
    expect(byStudent.get(f.studentAId)?.status).toBe('present');
    expect(byStudent.get(f.studentBId)?.status).toBe('absent');
    expect(byStudent.get(lateEnrollee.id)?.status).toBe('absent');
    expect(byStudent.has(f.outsiderId)).toBe(false);
  });

  it('marks every enrolled student ABSENT when nobody recorded attendance', async () => {
    const f = await fixture();
    await signIn('REP/FIN/001', PASSWORD);

    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-22',
        startTime: '10:00',
        topic: 'Nobody Marked',
      }),
    );
    const { session } = await createRes.json();

    const finRes = await finalizeSessionRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/finalize`),
      routeParams(session.id),
    );
    expect(finRes.status).toBe(200);
    const finData = await finRes.json();
    expect(finData.summary).toEqual({
      alreadyFinalized: false,
      totalEnrolled: 2,
      presentCount: 0,
      lateCount: 0,
      absentCount: 2,
      autoAbsentCount: 2,
    });
  });

  it('is idempotent on repeated finalization requests and prevents duplicate records', async () => {
    const f = await fixture();
    await signIn('REP/FIN/001', PASSWORD);

    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-23',
        startTime: '11:00',
        topic: 'Idempotent Finalize',
      }),
    );
    const { session } = await createRes.json();

    await updateRecordsRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/records`, {
        records: [{ studentId: f.studentAId, status: 'present' }],
      }),
      routeParams(session.id),
    );

    const firstFin = await finalizeSessionRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/finalize`),
      routeParams(session.id),
    );
    expect(firstFin.status).toBe(200);
    expect((await firstFin.json()).summary.alreadyFinalized).toBe(false);

    const secondFin = await finalizeSessionRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/finalize`),
      routeParams(session.id),
    );
    expect(secondFin.status).toBe(200);
    expect((await secondFin.json()).summary).toEqual({
      alreadyFinalized: true,
      totalEnrolled: 2,
      presentCount: 1,
      lateCount: 0,
      absentCount: 1,
      autoAbsentCount: 0,
    });

    const rowCounts = await withOwner(async (db) => {
      const recs = await db.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM public.attendance_records WHERE session_id = $1`,
        [session.id],
      );
      const audits = await db.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM public.audit_logs
         WHERE action = 'attendance.session_finalized' AND entity_id = $1`,
        [session.id],
      );
      return {
        records: recs.rows[0].count,
        audits: audits.rows[0].count,
      };
    });
    expect(rowCounts.records).toBe(2);
    expect(rowCounts.audits).toBe(1);
  });

  it('forbids unauthorized students and unassigned course reps from finalizing', async () => {
    const f = await fixture();
    await signIn('REP/FIN/001', PASSWORD);

    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-24',
        startTime: '12:00',
        topic: 'Authz Guard',
      }),
    );
    const { session } = await createRes.json();

    await signIn('STU/FIN/001', PASSWORD);
    const studentFin = await finalizeSessionRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/finalize`),
      routeParams(session.id),
    );
    expect(studentFin.status).toBe(403);

    await signIn('REP/FIN/002', PASSWORD);
    const otherRepFin = await finalizeSessionRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/finalize`),
      routeParams(session.id),
    );
    expect([403, 404]).toContain(otherRepFin.status);
  });

  it('rejects code and QR attendance submissions after finalization', async () => {
    const f = await fixture();
    await signIn('REP/FIN/001', PASSWORD);

    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-25',
        startTime: '13:00',
        topic: 'Code & QR Post-Finalize',
      }),
    );
    const { session } = await createRes.json();

    const codeRes = await manageCodeRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/code`, {
        action: 'generate',
        ttlMinutes: 15,
        location: CLASSROOM,
      }),
      routeParams(session.id),
    );
    const { code } = await codeRes.json();

    const qrRes = await qrRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/qr`, {
        location: CLASSROOM,
      }),
      routeParams(session.id),
    );
    const { token } = await qrRes.json();

    const finRes = await finalizeSessionRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/finalize`),
      routeParams(session.id),
    );
    expect(finRes.status).toBe(200);

    await signIn('STU/FIN/001', PASSWORD);
    const codeCheckIn = await checkInRoute(
      jsonRequest('http://localhost/api/attendance/check-in', {
        sessionId: session.id,
        code,
        location: CLASSROOM,
      }),
    );
    expect(codeCheckIn.status).toBeGreaterThanOrEqual(400);

    const qrCheckIn = await qrCheckInRoute(
      jsonRequest('http://localhost/api/attendance/qr-check-in', {
        token,
        location: CLASSROOM,
      }),
    );
    expect(qrCheckIn.status).toBeGreaterThanOrEqual(400);
  });

  it('handles concurrent student check-in and finalization safely without duplicate rows', async () => {
    const f = await fixture();
    await signIn('REP/FIN/001', PASSWORD);

    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-26',
        startTime: '14:00',
        topic: 'Concurrent Finalize',
      }),
    );
    const { session } = await createRes.json();

    const codeRes = await manageCodeRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/code`, {
        action: 'generate',
        ttlMinutes: 15,
        location: CLASSROOM,
      }),
      routeParams(session.id),
    );
    const { code } = await codeRes.json();

    const [checkInRes, finalizeRes] = await Promise.all([
      (async () => {
        await signIn('STU/FIN/001', PASSWORD);
        return checkInRoute(
          jsonRequest('http://localhost/api/attendance/check-in', {
            sessionId: session.id,
            code,
            location: CLASSROOM,
          }),
        );
      })(),
      (async () => {
        await signIn('REP/FIN/001', PASSWORD);
        return finalizeSessionRoute(
          jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/finalize`),
          routeParams(session.id),
        );
      })(),
    ]);

    expect(finalizeRes.status).toBe(200);
    expect([200, 400, 409]).toContain(checkInRes.status);

    const count = await withOwner(async (db) => {
      const res = await db.query<{ count: number; status: string }>(
        `SELECT COUNT(*)::int AS count, MAX(status) AS status
         FROM public.attendance_records
         WHERE session_id = $1 AND student_id = $2`,
        [session.id, f.studentAId],
      );
      return res.rows[0];
    });
    expect(count.count).toBe(1);
    expect(['present', 'absent']).toContain(count.status);
  });

  it('updates student, rep, admin statistics, PDF reports, and audit logs with auto-absent records', async () => {
    const f = await fixture();
    await signIn('REP/FIN/001', PASSWORD);

    const createRes = await createSessionRoute(
      jsonRequest('http://localhost/api/attendance/sessions', {
        courseId: f.courseA,
        sessionDate: '2026-11-27',
        startTime: '15:00',
        topic: 'Analytics & PDF Verification',
      }),
    );
    const { session } = await createRes.json();

    const finRes = await updateRecordsRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${session.id}/records`, {
        records: [{ studentId: f.studentAId, status: 'present' }],
        finalize: true,
      }),
      routeParams(session.id),
    );
    expect(finRes.status).toBe(200);

    // 1. Audit log check
    const auditEntry = await withOwner(async (db) => {
      const res = await db.query<{ actor_id: string; entity_id: string; details: any }>(
        `SELECT actor_id, entity_id, details
         FROM public.audit_logs
         WHERE action = 'attendance.session_finalized' AND entity_id = $1`,
        [session.id],
      );
      return res.rows[0];
    });
    expect(auditEntry).toBeTruthy();
    expect(auditEntry.actor_id).toBe(f.repId);
    expect(auditEntry.entity_id).toBe(session.id);
    expect(auditEntry.details).toMatchObject({
      finalizedBy: f.repId,
      presentCount: 1,
      absentCount: 1,
      autoAbsentCount: 1,
    });

    // 2. Student B statistics (auto-marked absent)
    await signIn('STU/FIN/002', PASSWORD);
    const stuStatsRes = await getStudentAttendanceRoute(
      new Request(`http://localhost/api/attendance/student?courseId=${f.courseA}`),
    );
    expect(stuStatsRes.status).toBe(200);
    const stuStats = await stuStatsRes.json();
    expect(stuStats.stats.totalFinalizedSessions).toBe(1);
    expect(stuStats.stats.absentCount).toBe(1);
    expect(stuStats.stats.presentCount).toBe(0);
    expect(stuStats.stats.attendancePercentage).toBe(0);

    // 3. Rep analytics (monthly trends reflect auto-absent)
    await signIn('REP/FIN/001', PASSWORD);
    const repAnalyticsRes = await analyticsRoute(
      new Request(`http://localhost/api/attendance/analytics?courseId=${f.courseA}`),
    );
    expect(repAnalyticsRes.status).toBe(200);
    const repAnalytics = await repAnalyticsRes.json();
    expect(repAnalytics.analytics.summary.totalFinalizedSessions).toBe(1);
    expect(repAnalytics.analytics.monthlyTrends[0]).toMatchObject({
      presentRecords: 1,
      absentRecords: 1,
    });

    // 4. Admin analytics & PDF export (includes student names, index numbers, status, totals)
    await signIn('ADMIN/FINALIZE', PASSWORD);
    const adminAnalyticsRes = await analyticsRoute(
      new Request(`http://localhost/api/attendance/analytics?courseId=${f.courseA}`),
    );
    expect(adminAnalyticsRes.status).toBe(200);
    const adminAnalytics = await adminAnalyticsRes.json();
    expect(adminAnalytics.analytics.summary.totalFinalizedSessions).toBe(1);
    expect(adminAnalytics.analytics.summary.averageAttendancePercentage).toBe(50);

    const pdfRes = await pdfRoute(
      new Request(`http://localhost/api/attendance/analytics/export/pdf?courseId=${f.courseA}`),
    );
    expect(pdfRes.status).toBe(200);
    const pdfText = extractPdfText(Buffer.from(await pdfRes.arrayBuffer()));
    expect(pdfText).toContain('Alice Present');
    expect(pdfText).toContain('STU/FIN/001');
    expect(pdfText).toContain('Bob Absent');
    expect(pdfText).toContain('STU/FIN/002');
    expect(pdfText).toContain('ATTENDED');
    expect(pdfText).toContain('ABSENCES');
    expect(pdfText).toContain('100%');
    expect(pdfText).toContain('0%');
    expect(pdfText).toContain('CSC401');

    // 5. Admin overview
    const overviewRes = await getOverviewRoute();
    expect(overviewRes.status).toBe(200);
    const overviewData = await overviewRes.json();
    expect(overviewData.overview.finalizedSessions).toBe(1);
    expect(overviewData.overview.overallAttendanceRate).toBe(50);
    const courseOverview = overviewData.overview.courses.find(
      (c: any) => c.courseId === f.courseA,
    );
    expect(courseOverview).toMatchObject({
      courseId: f.courseA,
      finalizedCount: 1,
      presentCount: 1,
      totalRecords: 2,
      attendancePercentage: 50,
    });
  });
});
