/**
 * QR code attendance tests.
 *
 * Exercises QR token generation, validation, expiration, revocation, and
 * QR-based check-in with mandatory GPS verification.
 */
import { createHash } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '@/lib/types';
import { withOwner } from '@/server/db/client';
import {
  appointRepresentative,
  clearDatabase,
  createCourse,
  createTestDatabase,
  enrollTestStudent,
  registerTestStudent,
  signIn,
} from './helpers';
import { POST as createSessionRoute } from '@/app/api/attendance/sessions/route';
import { POST as manageCodeRoute } from '@/app/api/attendance/sessions/[id]/code/route';
import { POST as qrRoute } from '@/app/api/attendance/sessions/[id]/qr/route';
import { POST as qrCheckInRoute } from '@/app/api/attendance/qr-check-in/route';
import { POST as checkInRoute } from '@/app/api/attendance/check-in/route';
import { GET as activeSessionsRoute } from '@/app/api/attendance/check-in/sessions/route';
import { POST as updateRecordsRoute } from '@/app/api/attendance/sessions/[id]/records/route';

const PASSWORD = 'password123';
const CLASSROOM = { latitude: 0, longitude: 0, accuracyMeters: 5 };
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

function pointAt(distanceMeters: number) {
  return {
    latitude: distanceMeters / 111_320,
    longitude: 0,
    accuracyMeters: 5,
  };
}

interface Fixture {
  rep: Actor;
  student: Actor;
  secondStudent: Actor;
  course: string;
}

async function fixture(): Promise<Fixture> {
  const repAccount = await registerTestStudent({
    indexNumber: 'QR/REP',
    password: PASSWORD,
    displayName: 'QR Representative',
  });
  const studentAccount = await registerTestStudent({
    indexNumber: 'QR/STUDENT',
    password: PASSWORD,
    displayName: 'QR Student',
  });
  const secondStudentAccount = await registerTestStudent({
    indexNumber: 'QR/STUDENT2',
    password: PASSWORD,
    displayName: 'QR Student Two',
  });
  const course = await createCourse({ courseName: 'QR Attendance', courseCode: 'QR101' });

  await enrollTestStudent(studentAccount.id, course);
  await enrollTestStudent(secondStudentAccount.id, course);
  await appointRepresentative(repAccount.id, [course]);

  return {
    rep: await signIn('QR/REP', PASSWORD),
    student: await signIn('QR/STUDENT', PASSWORD),
    secondStudent: await signIn('QR/STUDENT2', PASSWORD),
    course,
  };
}

async function createCodeSession(
  actor: Actor,
  courseId: string,
): Promise<{ id: string; code: string }> {
  await signIn('QR/REP', PASSWORD);
  const response = await createSessionRoute(jsonRequest(
    'http://localhost/api/attendance/sessions',
    {
      courseId,
      sessionDate: '2026-11-15',
      startTime: `09:${String(sessionSequence++).padStart(2, '0')}`,
      topic: 'QR lecture',
      location: CLASSROOM,
      codeCheckIn: {
        durationMinutes: 10,
        lateMinutes: 0,
      },
    },
  ));
  expect(response.status).toBe(201);
  const data = await response.json();
  return { id: data.session.id, code: data.session.checkInCode };
}

async function generateQRToken(sessionId: string): Promise<{ token: string; expiresAt: string }> {
  const response = await qrRoute(jsonRequest(
    `http://localhost/api/attendance/sessions/${sessionId}/qr`,
    { regenerate: true },
  ), routeParams(sessionId));
  expect(response.status).toBe(200);
  return response.json();
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function qrCheckInAs(
  indexNumber: string,
  qrToken: string,
  location: { latitude: number; longitude: number; accuracyMeters: number },
) {
  await signIn(indexNumber, PASSWORD);
  return qrCheckInRoute(jsonRequest('http://localhost/api/attendance/qr-check-in', {
    qrToken,
    location,
  }));
}

async function qrCheckIn(
  _actor: Actor,
  qrToken: string,
  location: { latitude: number; longitude: number; accuracyMeters: number },
) {
  return qrCheckInAs('QR/STUDENT', qrToken, location);
}

describe('QR code attendance', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    sessionSequence = 0;
  });

  it('generates a short-lived QR token for a session', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);

    const token = await generateQRToken(session.id);
    expect(token.token).toMatch(/^[0-9a-f]{64}$/);
    expect(token.expiresAt).toBeTruthy();

    const stored = await withOwner(async (tx) => {
      const result = await tx.query<{ token_hash: string }>(
        'SELECT token_hash FROM public.attendance_qr_tokens WHERE session_id = $1',
        [session.id],
      );
      return result.rows;
    });
    expect(stored).toHaveLength(1);
    expect(stored[0].token_hash).toBe(tokenHash(token.token));
    expect(stored[0].token_hash).not.toBe(token.token);

    // The displayed token must work for every student during its lifetime.
    const first = await qrCheckIn(data.student, token.token, CLASSROOM);
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.status).toBe('present');
    expect(body.verificationMethod).toBe('QR');
    expect(body.distanceMeters).toBe(0);

    const second = await qrCheckInAs('QR/STUDENT2', token.token, CLASSROOM);
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.status).toBe('present');
    expect(secondBody.verificationMethod).toBe('QR');
  });

  it('rejects check-in with an invalid QR token', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);
    await generateQRToken(session.id);

    const result = await qrCheckIn(data.student, 'invalid-token', CLASSROOM);
    expect(result.status).toBe(400);
  });

  it('rejects check-in with an expired QR token', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);

    // Generate a token, then manually expire it in the database.
    const { token } = await generateQRToken(session.id);
    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.attendance_qr_tokens SET expires_at = now() - interval '1 second'
          WHERE token_hash = $1`,
        [tokenHash(token)],
      );
    });

    const result = await qrCheckIn(data.student, token, CLASSROOM);
    expect(result.status).toBe(400);
  });

  it('invalidates QR token when the attendance code is revoked', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);

    const { token } = await generateQRToken(session.id);

    // Revoke the code.
    await signIn('QR/REP', PASSWORD);
    const revoke = await manageCodeRoute(jsonRequest(
      `http://localhost/api/attendance/sessions/${session.id}/code`,
      { action: 'revoke' },
    ), routeParams(session.id));
    expect(revoke.status).toBe(200);

    const invalidated = await withOwner(async (tx) => {
      const result = await tx.query<{ invalidated_at: unknown }>(
        'SELECT invalidated_at FROM public.attendance_qr_tokens WHERE token_hash = $1',
        [tokenHash(token)],
      );
      return result.rows[0];
    });
    expect(invalidated.invalidated_at).not.toBeNull();

    // QR check-in should fail after revocation.
    const result = await qrCheckIn(data.student, token, CLASSROOM);
    expect(result.status).toBe(400);
  });

  it('invalidates QR token when the session is finalized', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);
    const { token } = await generateQRToken(session.id);

    // Check in first to create a record.
    await qrCheckIn(data.student, token, CLASSROOM);

    // Finalize the session.
    await signIn('QR/REP', PASSWORD);
    const finalize = await updateRecordsRoute(
      jsonRequest(
        `http://localhost/api/attendance/sessions/${session.id}/records`,
        { records: [], finalize: true },
      ),
      routeParams(session.id),
    );
    expect(finalize.status).toBe(200);

    // Generate a new token - should fail because session is finalized.
    const regen = await qrRoute(jsonRequest(
      `http://localhost/api/attendance/sessions/${session.id}/qr`,
      { regenerate: true },
    ), routeParams(session.id));
    expect(regen.status).toBe(409);
  });

  it('prevents duplicate attendance via QR', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);
    const { token } = await generateQRToken(session.id);

    // First check-in succeeds.
    const first = await qrCheckIn(data.student, token, CLASSROOM);
    expect(first.status).toBe(200);

    // Generate a new token as the rep and try again - should fail (already submitted).
    await signIn('QR/REP', PASSWORD);
    const { token: secondToken } = await generateQRToken(session.id);
    const second = await qrCheckIn(data.student, secondToken, CLASSROOM);
    expect(second.status).toBe(409);
  });

  it('prevents mixing QR and manual code submissions', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);
    const { token } = await generateQRToken(session.id);

    const qrFirst = await qrCheckIn(data.student, token, CLASSROOM);
    expect(qrFirst.status).toBe(200);

    await signIn('QR/STUDENT', PASSWORD);
    const codeAfterQr = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: session.id, code: session.code, location: CLASSROOM },
    ));
    expect(codeAfterQr.status).toBe(409);

    await signIn('QR/STUDENT2', PASSWORD);
    const codeFirst = await checkInRoute(jsonRequest(
      'http://localhost/api/attendance/check-in',
      { sessionId: session.id, code: session.code, location: CLASSROOM },
    ));
    expect(codeFirst.status).toBe(200);

    await signIn('QR/REP', PASSWORD);
    const { token: freshToken } = await generateQRToken(session.id);
    const qrAfterCode = await qrCheckInAs('QR/STUDENT2', freshToken, CLASSROOM);
    expect(qrAfterCode.status).toBe(409);
  });

  it('invalidates the previous token when a new QR token is generated', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);

    const first = await generateQRToken(session.id);
    const second = await generateQRToken(session.id);
    expect(second.token).not.toBe(first.token);

    const stale = await qrCheckIn(data.student, first.token, CLASSROOM);
    expect(stale.status).toBe(400);

    const current = await qrCheckIn(data.student, second.token, CLASSROOM);
    expect(current.status).toBe(200);
  });

  it('rejects QR check-in without a location or with invalid coordinates', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);
    const { token } = await generateQRToken(session.id);

    await signIn('QR/STUDENT', PASSWORD);
    const missing = await qrCheckInRoute(jsonRequest(
      'http://localhost/api/attendance/qr-check-in',
      { qrToken: token },
    ));
    expect(missing.status).toBe(400);

    const invalid = await qrCheckIn(data.student, token, {
      latitude: 200,
      longitude: 0,
      accuracyMeters: 5,
    });
    expect(invalid.status).toBe(400);
  });

  it('allows only one of two concurrent QR submissions for the same student', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);
    const { token } = await generateQRToken(session.id);

    await signIn('QR/STUDENT', PASSWORD);
    const request = () => qrCheckInRoute(jsonRequest(
      'http://localhost/api/attendance/qr-check-in',
      { qrToken: token, location: CLASSROOM },
    ));
    const responses = await Promise.all([request(), request()]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
  });

  it('rejects QR token generation by a student', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);

    await signIn('QR/STUDENT', PASSWORD);
    const response = await qrRoute(jsonRequest(
      `http://localhost/api/attendance/sessions/${session.id}/qr`,
      { regenerate: true },
    ), routeParams(session.id));
    expect(response.status).toBe(403);
  });

  it('rejects QR check-in outside the geofence', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);
    const { token } = await generateQRToken(session.id);

    // 600m away from the classroom (50m radius).
    const result = await qrCheckIn(data.student, token, pointAt(600));
    expect(result.status).toBe(403);
    const body = await result.json();
    expect(body.error).toBe('You are outside the permitted attendance area.');
  });

  it('rejects QR check-in with poor GPS accuracy', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);
    const { token } = await generateQRToken(session.id);

    const result = await qrCheckIn(data.student, token, {
      ...CLASSROOM,
      accuracyMeters: 31,
    });
    expect(result.status).toBe(400);
    const body = await result.json();
    expect(body.error).toBe('Your GPS accuracy is insufficient. Please retry.');
  });

  it('lists active QR check-in sessions for students', async () => {
    const data = await fixture();
    const session = await createCodeSession(data.rep, data.course);
    await generateQRToken(session.id);

    await signIn('QR/STUDENT', PASSWORD);
    const sessions = await activeSessionsRoute();
    expect(sessions.status).toBe(200);
    const body = await sessions.json();
    expect(body.sessions).toHaveLength(1);
    expect(body.sessions[0].id).toBe(session.id);
  });
});
