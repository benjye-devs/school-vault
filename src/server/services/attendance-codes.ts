import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  ATTENDANCE_RADIUS_METERS,
  LOCATION_MESSAGES,
  MAX_GPS_ACCURACY_METERS,
  isValidAttendanceCoordinates,
  type AttendanceLocation,
} from '@/lib/attendance-location';
import type { Actor, AttendanceRecordStatus, AttendanceVerificationStatus } from '@/lib/types';
import { withActor } from '@/server/db/client';
import { badRequest, conflict, forbidden, notFound } from '@/server/errors';
import { assertAttendanceManager } from '@/server/auth/guards';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 12;

export interface AttendanceCodeSettings {
  durationMinutes: number;
  lateMinutes: number;
}

export interface StoredCode {
  hash: string;
  salt: string;
  code: string;
}

export interface AttendanceCodeStatus {
  status: 'none' | 'active' | 'expired' | 'revoked' | 'finalized';
  createdBy: string | null;
  createdAt: string | null;
  expiresAt: string | null;
  lateDeadline: string | null;
  revokedAt: string | null;
  locationEnabled: boolean;
  permittedRadiusMeters: number | null;
  verifiedCount: number;
  flaggedCount: number;
}

export interface ActiveCheckInSession {
  id: string;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  sessionDate: string;
  startTime: string;
  topic: string | null;
  expiresAt: string;
  lateDeadline: string | null;
  myStatus: AttendanceRecordStatus;
  requiresLocation: boolean;
  permittedRadiusMeters: number | null;
}

interface CodeSessionRow {
  attendance_code_hash: string;
  attendance_code_salt: string;
  attendance_code_expires_at: string;
  attendance_late_deadline: string | null;
  attendance_code_revoked_at: string | null;
  status: 'draft' | 'finalized';
  record_status: AttendanceRecordStatus | null;
  location_required: boolean;
  permitted_radius_meters: number | null;
}

function normaliseCode(code: string): string {
  return code.trim().toUpperCase().replace(/[\s-]/g, '');
}

export function prepareAttendanceCode(): StoredCode {
  const raw = Array.from({ length: CODE_LENGTH }, () =>
    CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
  ).join('');
  const salt = randomBytes(16);
  const hash = scryptSync(raw, salt, 32, { N: 16_384, r: 8, p: 1 }).toString('hex');
  return {
    code: `${raw.slice(0, 6)}-${raw.slice(6)}`,
    hash,
    salt: salt.toString('hex'),
  };
}

function matchesCode(rawCode: string, hash: string, salt: string): boolean {
  if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(rawCode)) return false;
  const actual = scryptSync(rawCode, Buffer.from(salt, 'hex'), 32, {
    N: 16_384,
    r: 8,
    p: 1,
  });
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function validateAttendanceCodeSettings(settings: AttendanceCodeSettings): void {
  if (![5, 10, 15, 20, 30].includes(settings.durationMinutes)) {
    throw badRequest('Choose a code duration of 5, 10, 15, 20, or 30 minutes.');
  }
  if (![0, 5, 10, 15, 20, 30].includes(settings.lateMinutes)) {
    throw badRequest('Choose a late check-in period of 0, 5, 10, 15, 20, or 30 minutes.');
  }
}

export function validateSubmittedLocation(location: AttendanceLocation): void {
  if (!isValidAttendanceCoordinates(location)) {
    throw badRequest(LOCATION_MESSAGES.unavailable);
  }
  if (location.accuracyMeters > MAX_GPS_ACCURACY_METERS) {
    throw badRequest(LOCATION_MESSAGES.poorAccuracy);
  }
}

export async function listActiveAttendanceCheckIns(
  actor: Actor,
): Promise<ActiveCheckInSession[]> {
  if (actor.role !== 'student') {
    throw forbidden('Only students can view attendance check-in sessions.');
  }

  return withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      id: string;
      course_id: string;
      course_name: string;
      course_code: string | null;
      session_date: string | Date;
      start_time: string;
      topic: string | null;
      attendance_code_expires_at: unknown;
      attendance_late_deadline: unknown;
      record_status: AttendanceRecordStatus;
      location_required: boolean;
      permitted_radius_meters: number | null;
    }>(
      `SELECT s.id, s.course_id, c.course_name, c.course_code,
              s.session_date, s.start_time, s.topic,
              s.attendance_code_expires_at, s.attendance_late_deadline,
              r.status AS record_status,
              (s.location_latitude IS NOT NULL) AS location_required,
              s.permitted_radius_meters
         FROM public.attendance_sessions s
         JOIN public.courses c ON c.id = s.course_id
         JOIN public.profiles p
           ON p.id = $1
          AND p.role = 'student'
          AND p.account_status = 'active'
          AND p.registration_status = 'approved'
         LEFT JOIN public.attendance_records r
           ON r.session_id = s.id AND r.student_id = $1
        WHERE s.status = 'draft'
          AND s.attendance_code_hash IS NOT NULL
          AND s.attendance_code_revoked_at IS NULL
          AND now() <= COALESCE(s.attendance_late_deadline, s.attendance_code_expires_at)
          AND (
            s.location_latitude IS NULL
            OR EXISTS (
              SELECT 1 FROM public.course_enrollments e
               WHERE e.course_id = s.course_id
                 AND e.student_id = $1
                 AND e.enrolled_on <= s.session_date
                 AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= s.session_date)
            )
          )
        ORDER BY s.session_date DESC, s.start_time DESC`,
      [actor.id],
    );
    return result.rows.map((row) => ({
      id: row.id,
      courseId: row.course_id,
      courseName: row.course_name,
      courseCode: row.course_code,
      sessionDate: typeof row.session_date === 'string'
        ? row.session_date.slice(0, 10)
        : row.session_date.toISOString().slice(0, 10),
      startTime: row.start_time.slice(0, 5),
      topic: row.topic,
      expiresAt: new Date(String(row.attendance_code_expires_at)).toISOString(),
      lateDeadline: row.attendance_late_deadline
        ? new Date(String(row.attendance_late_deadline)).toISOString()
        : null,
      myStatus: row.record_status ?? 'pending',
      requiresLocation: row.location_required,
      permittedRadiusMeters: row.permitted_radius_meters,
    }));
  });
}

export async function submitAttendanceCode(
  actor: Actor,
  sessionId: string,
  code: string,
  location: AttendanceLocation | null,
): Promise<{
  status: AttendanceRecordStatus;
  markedAt: string;
  distanceMeters: number | null;
  verificationStatus: AttendanceVerificationStatus;
  suspicious: boolean;
  verificationMethod: 'CODE';
}> {
  if (actor.role !== 'student') {
    throw forbidden('Only students can submit an attendance code.');
  }
  const normalised = normaliseCode(code);
  if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(normalised)) {
    throw badRequest('Enter the 12-character attendance code.');
  }
  if (!location) {
    throw badRequest(LOCATION_MESSAGES.unavailable);
  }
  validateSubmittedLocation(location);

  return withActor(actor.id, async (tx) => {
    const lookup = await tx.query<CodeSessionRow>(
      `SELECT * FROM public.get_attendance_code_for_checkin($1)`,
      [sessionId],
    );
    const session = lookup.rows[0];
    if (!session) throw notFound(LOCATION_MESSAGES.sessionClosed);
    if (!matchesCode(normalised, session.attendance_code_hash, session.attendance_code_salt)) {
      throw badRequest('The attendance code is incorrect.');
    }
    if (session.status === 'finalized') {
      throw conflict(LOCATION_MESSAGES.sessionClosed);
    }
    if (session.attendance_code_revoked_at) {
      throw badRequest(LOCATION_MESSAGES.sessionClosed);
    }
    try {
      const submitted = await tx.query<{ status: AttendanceRecordStatus }>(
        `SELECT public.submit_attendance_code($1, $2, $3, $4, $5) AS status`,
        [
          sessionId,
          session.attendance_code_hash,
          location.latitude,
          location.longitude,
          location.accuracyMeters,
        ],
      );
      const marked = await tx.query<{
        marked_at: unknown;
        distance_from_session_meters: number | null;
        verification_status: AttendanceVerificationStatus;
      }>(
        `SELECT marked_at, distance_from_session_meters, verification_status
           FROM public.attendance_records
          WHERE session_id = $1 AND student_id = $2`,
        [sessionId, actor.id],
      );
      const verificationStatus = marked.rows[0]?.verification_status ?? 'not_required';
      return {
        status: submitted.rows[0].status,
        markedAt: new Date(String(marked.rows[0].marked_at)).toISOString(),
        distanceMeters: marked.rows[0]?.distance_from_session_meters ?? null,
        verificationStatus,
        suspicious: verificationStatus === 'flagged',
        verificationMethod: 'CODE',
      };
    } catch (error) {
      const candidate = error as { code?: string; message?: string };
      const message = candidate.message ?? '';
      if (candidate.code === '23505' || message.includes('attendance already submitted')) {
        throw conflict(LOCATION_MESSAGES.alreadyMarked);
      }
      if (message.includes('attendance code expired') || message.includes('session no longer available')) {
        throw badRequest(LOCATION_MESSAGES.sessionClosed);
      }
      if (message.includes('attendance code revoked')) {
        throw badRequest(LOCATION_MESSAGES.sessionClosed);
      }
      if (message.includes('invalid attendance code or session')) {
        throw badRequest(LOCATION_MESSAGES.sessionClosed);
      }
      if (message.includes('outside attendance area')) {
        throw forbidden(LOCATION_MESSAGES.outsideRange);
      }
      if (message.includes('location unavailable') || message.includes('invalid location coordinates')) {
        throw badRequest(LOCATION_MESSAGES.unavailable);
      }
      if (message.includes('session has no classroom location configured')) {
        throw badRequest('This session has no classroom location configured. Ask your representative to set one.');
      }
      if (message.includes('poor GPS accuracy')) {
        throw badRequest(LOCATION_MESSAGES.poorAccuracy);
      }
      if (message.includes('student not enrolled')) {
        throw forbidden(LOCATION_MESSAGES.notEnrolled);
      }
      throw error;
    }
  });
}

export async function getAttendanceCodeStatus(
  actor: Actor,
  sessionId: string,
): Promise<AttendanceCodeStatus> {
  const row = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      course_id: string;
      status: 'draft' | 'finalized';
      has_code: boolean;
      created_by: string | null;
      created_at: unknown;
      expires_at: unknown;
      late_deadline: unknown;
      revoked_at: unknown;
      location_enabled: boolean;
      permitted_radius_meters: number | null;
      verified_count: number | string;
      flagged_count: number | string;
    }>(
      `SELECT s.course_id, s.status,
              s.attendance_code_hash IS NOT NULL AS has_code,
              s.attendance_code_created_by AS created_by,
              s.attendance_code_created_at AS created_at,
              s.attendance_code_expires_at AS expires_at,
              s.attendance_late_deadline AS late_deadline,
              s.attendance_code_revoked_at AS revoked_at,
              (s.location_latitude IS NOT NULL) AS location_enabled,
              s.permitted_radius_meters,
              (SELECT count(*)::int FROM public.attendance_records r
                WHERE r.session_id = s.id
                  AND r.verification_status = 'verified') AS verified_count,
              (SELECT count(*)::int FROM public.attendance_records r
                WHERE r.session_id = s.id
                  AND r.verification_status = 'flagged') AS flagged_count
         FROM public.attendance_sessions s
        WHERE s.id = $1`,
      [sessionId],
    );
    return result.rows[0];
  });
  if (!row) throw notFound('That attendance session could not be found.');
  await assertAttendanceManager(actor, row.course_id);

  let status: AttendanceCodeStatus['status'] = 'none';
  if (row.status === 'finalized') status = 'finalized';
  else if (row.revoked_at) status = 'revoked';
  else if (row.has_code) {
    status = row.expires_at && Date.parse(String(row.expires_at)) >= Date.now()
      ? 'active'
      : 'expired';
  }

  return {
    status,
    createdBy: row.created_by,
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : null,
    expiresAt: row.expires_at ? new Date(String(row.expires_at)).toISOString() : null,
    lateDeadline: row.late_deadline ? new Date(String(row.late_deadline)).toISOString() : null,
    revokedAt: row.revoked_at ? new Date(String(row.revoked_at)).toISOString() : null,
    locationEnabled: row.location_enabled,
    permittedRadiusMeters: row.location_enabled
      ? (row.permitted_radius_meters ?? ATTENDANCE_RADIUS_METERS)
      : null,
    verifiedCount: Number(row.verified_count ?? 0),
    flaggedCount: Number(row.flagged_count ?? 0),
  };
}

export async function manageAttendanceCode(
  actor: Actor,
  sessionId: string,
  action: 'generate' | 'revoke',
  settings?: AttendanceCodeSettings,
): Promise<{ code?: string; status: AttendanceCodeStatus }> {
  const session = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      course_id: string;
      status: 'draft' | 'finalized';
      has_code: boolean;
    }>(
      `SELECT course_id, status, attendance_code_hash IS NOT NULL AS has_code
         FROM public.attendance_sessions WHERE id = $1`,
      [sessionId],
    );
    return result.rows[0];
  });
  if (!session) throw notFound('That attendance session could not be found.');
  await assertAttendanceManager(actor, session.course_id);
  if (session.status === 'finalized') {
    throw conflict('A finalized attendance session cannot change its code.');
  }

  if (action === 'revoke') {
    const changed = await withActor(actor.id, async (tx) => {
      const result = await tx.query(
        `UPDATE public.attendance_sessions
            SET attendance_code_revoked_at = clock_timestamp(),
                attendance_code_revoked_by = $2
          WHERE id = $1
            AND attendance_code_hash IS NOT NULL
            AND attendance_code_revoked_at IS NULL`,
        [sessionId, actor.id],
      );
      if (result.rowCount > 0) {
        await tx.query(
          `SELECT public.write_audit(
             'attendance.code_revoked', 'attendance_session', $1, '{}'::jsonb, $2
           )`,
          [sessionId, actor.id],
        );
      }
      return result.rowCount;
    });
    if (changed === 0) throw conflict('There is no active attendance code to revoke.');
    return { status: await getAttendanceCodeStatus(actor, sessionId) };
  }

  if (!settings) throw badRequest('Attendance code settings are required.');
  validateAttendanceCodeSettings(settings);
  const stored = prepareAttendanceCode();
  await withActor(actor.id, async (tx) => {
    const updated = await tx.query(
      `UPDATE public.attendance_sessions
          SET attendance_code_hash = $2,
              attendance_code_salt = $3,
              attendance_code_created_by = $6,
              attendance_code_created_at = clock_timestamp(),
              attendance_code_expires_at = clock_timestamp() + ($4::integer * interval '1 minute'),
              attendance_code_revoked_at = NULL,
              attendance_code_revoked_by = NULL,
              attendance_late_deadline = CASE
                WHEN $5 > 0
                THEN clock_timestamp() + (($4::integer + $5::integer) * interval '1 minute')
                ELSE NULL
              END
        WHERE id = $1 AND status = 'draft'`,
      [sessionId, stored.hash, stored.salt, settings.durationMinutes, settings.lateMinutes, actor.id],
    );
    if (updated.rowCount === 0) {
      throw conflict('This attendance session has already been finalized.');
    }
    await tx.query(
      `SELECT public.write_audit(
         $2, 'attendance_session', $1, $3::jsonb, $4
       )`,
      [
        sessionId,
        session.has_code ? 'attendance.code_replaced' : 'attendance.code_generated',
        JSON.stringify({
          durationMinutes: settings.durationMinutes,
          lateMinutes: settings.lateMinutes,
          replacedExistingCode: session.has_code,
        }),
        actor.id,
      ],
    );
  });
  return {
    code: stored.code,
    status: await getAttendanceCodeStatus(actor, sessionId),
  };
}
