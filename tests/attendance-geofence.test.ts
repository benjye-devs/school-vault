import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '@/lib/types';
import { LOCATION_MESSAGES } from '@/lib/attendance-location';
import { requestAttendanceLocation } from '@/lib/geolocation';
import { withActor, withOwner } from '@/server/db/client';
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
import { POST as checkInRoute } from '@/app/api/attendance/check-in/route';
import { GET as activeSessionsRoute } from '@/app/api/attendance/check-in/sessions/route';
import { POST as manageCodeRoute } from '@/app/api/attendance/sessions/[id]/code/route';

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

/** At the equator one degree of latitude is approximately 111,320 metres. */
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
  outsider: Actor;
  course: string;
}

async function fixture(): Promise<Fixture> {
  const repAccount = await registerTestStudent({
    indexNumber: 'GEO/REP',
    password: PASSWORD,
    displayName: 'Geofence Representative',
  });
  const studentAccount = await registerTestStudent({
    indexNumber: 'GEO/STUDENT',
    password: PASSWORD,
    displayName: 'Geofence Student',
  });
  const outsiderAccount = await registerTestStudent({
    indexNumber: 'GEO/OUTSIDER',
    password: PASSWORD,
    displayName: 'Unenrolled Student',
  });
  const course = await createCourse({ courseName: 'GPS Attendance', courseCode: 'GEO101' });

  await enrollTestStudent(studentAccount.id, course);
  await appointRepresentative(repAccount.id, [course]);

  return {
    rep: await signIn('GEO/REP', PASSWORD),
    student: await signIn('GEO/STUDENT', PASSWORD),
    outsider: await signIn('GEO/OUTSIDER', PASSWORD),
    course,
  };
}

async function createGeofencedSession(
  actor: Actor,
  courseId: string,
  options: {
    durationMinutes?: number;
    lateMinutes?: number;
    centerAccuracy?: number;
  } = {},
): Promise<{ id: string; code: string }> {
  await signIn('GEO/REP', PASSWORD);
  const response = await createSessionRoute(jsonRequest(
    'http://localhost/api/attendance/sessions',
    {
      courseId,
      sessionDate: '2026-11-15',
      startTime: `09:${String(sessionSequence++).padStart(2, '0')}`,
      topic: 'Geofenced lecture',
      location: {
        ...CLASSROOM,
        accuracyMeters: options.centerAccuracy ?? CLASSROOM.accuracyMeters,
      },
      codeCheckIn: {
        durationMinutes: options.durationMinutes ?? 30,
        lateMinutes: options.lateMinutes ?? 0,
      },
    },
  ));
  expect(response.status).toBe(201);
  const data = await response.json();
  expect(data.session.locationEnabled).toBe(true);
  expect(data.session.permittedRadiusMeters).toBe(50);
  return { id: data.session.id, code: data.session.checkInCode };
}

function checkIn(sessionId: string, code: string, location: unknown, extra: object = {}) {
  return checkInRoute(jsonRequest('http://localhost/api/attendance/check-in', {
    sessionId,
    code,
    location,
    ...extra,
  }));
}

describe('GPS attendance geofence', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    sessionSequence = 0;
  });

  afterEach(() => {
    // Leave no mocked browser globals behind for other suites.
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'navigator');
  });

  it('accepts fixes at 10m, 30m and 49m and stores server-computed distance only', async () => {
    const data = await fixture();
    await signIn('GEO/REP', PASSWORD);

    for (const metres of [10, 30, 49]) {
      await signIn('GEO/REP', PASSWORD);
      const session = await createGeofencedSession(data.rep, data.course);
      await signIn('GEO/STUDENT', PASSWORD);
      const response = await checkIn(session.id, session.code, pointAt(metres));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.status).toBe('present');
      expect(body.error).toBeUndefined();
      expect(body.distanceMeters).toBeGreaterThan(metres - 2);
      expect(body.distanceMeters).toBeLessThan(metres + 2);

      const stored = await withOwner(async (tx) => {
        const result = await tx.query<{
          distance_from_session_meters: number;
          reported_accuracy_meters: number;
          verification_status: string;
        }>(
          `SELECT distance_from_session_meters, reported_accuracy_meters, verification_status
             FROM public.attendance_records
            WHERE session_id = $1 AND student_id = $2`,
          [session.id, data.student.id],
        );
        return result.rows[0];
      });
      expect(stored.distance_from_session_meters).toBeCloseTo(metres, 0);
      expect(stored.reported_accuracy_meters).toBe(5);
      expect(['verified', 'flagged']).toContain(stored.verification_status);
    }

    const columns = await withOwner(async (tx) => {
      const result = await tx.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'attendance_records'`,
      );
      return result.rows.map((row) => row.column_name);
    });
    expect(columns).not.toContain('check_in_latitude');
    expect(columns).not.toContain('check_in_longitude');
  });

  it('rejects fixes at 51m and 100m, even with forged distance/status fields', async () => {
    const data = await fixture();

    for (const metres of [51, 100]) {
      await signIn('GEO/REP', PASSWORD);
      const session = await createGeofencedSession(data.rep, data.course);
      await signIn('GEO/STUDENT', PASSWORD);
      const response = await checkIn(session.id, session.code, pointAt(metres), {
        distanceMeters: 0,
        status: 'present',
        verificationStatus: 'verified',
        permittedRadiusMeters: 999_999,
      });
      expect(response.status).toBe(403);
      expect((await response.json()).error).toBe(LOCATION_MESSAGES.outsideRange);
    }
  });

  it('rejects missing, inaccurate and out-of-range locations with exact messages', async () => {
    const data = await fixture();
    const session = await createGeofencedSession(data.rep, data.course);
    await signIn('GEO/STUDENT', PASSWORD);

    const missing = await checkIn(session.id, session.code, null);
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toBe(LOCATION_MESSAGES.unavailable);

    const poor = await checkIn(session.id, session.code, { ...pointAt(10), accuracyMeters: 31 });
    expect(poor.status).toBe(400);
    expect((await poor.json()).error).toBe(LOCATION_MESSAGES.poorAccuracy);

    const invalid = await checkIn(session.id, session.code, { ...pointAt(10), latitude: 91 });
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error).toBe(LOCATION_MESSAGES.unavailable);

    // 30m is the maximum acceptable accuracy; weak-but-acceptable fixes are
    // recorded but flagged for representative review.
    await signIn('GEO/REP', PASSWORD);
    const weakFixSession = await createGeofencedSession(data.rep, data.course);
    await signIn('GEO/STUDENT', PASSWORD);
    const weakFix = await checkIn(weakFixSession.id, weakFixSession.code, {
      ...pointAt(10),
      accuracyMeters: 30,
    });
    expect(weakFix.status).toBe(200);
    const weakBody = await weakFix.json();
    expect(weakBody.verificationStatus).toBe('flagged');
    expect(weakBody.suspicious).toBe(true);
  });

  it('maps browser permission and availability failures to the required messages', async () => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { isSecureContext: true },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        geolocation: {
          getCurrentPosition(
            _success: (position: unknown) => void,
            error: (failure: { code: number; PERMISSION_DENIED: number }) => void,
          ) {
            error({ code: 1, PERMISSION_DENIED: 1 });
          },
        },
      },
    });
    await expect(requestAttendanceLocation()).rejects.toThrow(LOCATION_MESSAGES.permissionDenied);

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        geolocation: {
          getCurrentPosition(
            _success: (position: unknown) => void,
            error: (failure: { code: number; PERMISSION_DENIED: number }) => void,
          ) {
            error({ code: 2, PERMISSION_DENIED: 1 });
          },
        },
      },
    });
    await expect(requestAttendanceLocation()).rejects.toThrow(LOCATION_MESSAGES.unavailable);
  });

  it('rejects expired, closed and duplicate check-ins', async () => {
    const data = await fixture();
    await signIn('GEO/REP', PASSWORD);
    const session = await createGeofencedSession(data.rep, data.course);
    await signIn('GEO/STUDENT', PASSWORD);

    const first = await checkIn(session.id, session.code, pointAt(10));
    expect(first.status).toBe(200);
    const duplicate = await checkIn(session.id, session.code, pointAt(10));
    expect(duplicate.status).toBe(409);
    expect((await duplicate.json()).error).toBe(LOCATION_MESSAGES.alreadyMarked);

    await signIn('GEO/REP', PASSWORD);
    const closedSession = await createGeofencedSession(data.rep, data.course);
    const closedResponse = await manageCodeRoute(
      jsonRequest(`http://localhost/api/attendance/sessions/${closedSession.id}/code`, { action: 'revoke' }),
      routeParams(closedSession.id),
    );
    expect(closedResponse.status).toBe(200);
    await signIn('GEO/STUDENT', PASSWORD);
    const closed = await checkIn(closedSession.id, closedSession.code, pointAt(10));
    expect(closed.status).toBe(400);
    expect((await closed.json()).error).toBe(LOCATION_MESSAGES.sessionClosed);

    await signIn('GEO/REP', PASSWORD);
    const expiredSession = await createGeofencedSession(data.rep, data.course);
    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.attendance_sessions
            SET attendance_code_expires_at = now() - interval '1 minute'
          WHERE id = $1`,
        [expiredSession.id],
      );
    });
    await signIn('GEO/STUDENT', PASSWORD);
    const expired = await checkIn(expiredSession.id, expiredSession.code, pointAt(10));
    expect(expired.status).toBe(400);
    expect((await expired.json()).error).toBe(LOCATION_MESSAGES.sessionClosed);
  });

  it('scopes geofenced sessions to enrolled students and blocks direct record writes', async () => {
    const data = await fixture();
    const session = await createGeofencedSession(data.rep, data.course);

    await signIn('GEO/OUTSIDER', PASSWORD);
    const active = await activeSessionsRoute();
    const activeData = await active.json();
    expect(activeData.sessions.map((item: { id: string }) => item.id)).not.toContain(session.id);
    const outsiderCheckIn = await checkIn(session.id, session.code, pointAt(10));
    expect(outsiderCheckIn.status).toBe(404);
    expect((await outsiderCheckIn.json()).error).toBe(LOCATION_MESSAGES.sessionClosed);

    await signIn('GEO/STUDENT', PASSWORD);
    await withActor(data.student.id, async (tx) => {
      await tx.query(
        `UPDATE public.attendance_records
            SET verification_status = 'verified', distance_from_session_meters = 0
          WHERE session_id = $1 AND student_id = $2`,
        [session.id, data.student.id],
      );
    });
    const unchanged = await withOwner(async (tx) => {
      const result = await tx.query<{
        verification_status: string;
        distance_from_session_meters: number | null;
      }>(
        `SELECT verification_status, distance_from_session_meters
           FROM public.attendance_records
          WHERE session_id = $1 AND student_id = $2`,
        [session.id, data.student.id],
      );
      return result.rows[0];
    });
    expect(unchanged.verification_status).toBe('not_required');
    expect(unchanged.distance_from_session_meters).toBeNull();
  });

  it('prevents students from creating geofenced sessions and partial geofence rows', async () => {
    const data = await fixture();
    await signIn('GEO/STUDENT', PASSWORD);
    const denied = await createSessionRoute(jsonRequest('http://localhost/api/attendance/sessions', {
      courseId: data.course,
      sessionDate: '2026-11-15',
      startTime: '11:00',
      location: CLASSROOM,
      codeCheckIn: { durationMinutes: 10, lateMinutes: 0 },
    }));
    expect(denied.status).toBe(403);

    const session = await createGeofencedSession(data.rep, data.course);
    await expect(withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.attendance_sessions SET location_longitude = NULL WHERE id = $1`,
        [session.id],
      );
    })).rejects.toThrow(/location_shape_check|check constraint/i);
  });
});
