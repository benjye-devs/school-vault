/**
 * Attendance Management System service.
 *
 * Course representatives manage attendance for their assigned courses.
 * Students view their personal attendance statistics and history.
 * Administrators have full visibility across all courses.
 *
 * Enforced by service logic AND Row Level Security in 0009_attendance.sql.
 */
import { createHash, randomBytes } from 'node:crypto';
import type {
  Actor,
  AdminAttendanceOverview,
  AttendanceRecord,
  AttendanceRecordStatus,
  AttendanceSession,
  AttendanceSessionStatus,
  AttendanceSessionWithRecords,
  AttendanceVerificationStatus,
  CourseRepAttendanceSummary,
  Role,
  StudentAttendanceHistoryItem,
  StudentAttendanceStat,
} from '@/lib/types';
import {
  ATTENDANCE_RADIUS_METERS,
  LOCATION_MESSAGES,
  MAX_GPS_ACCURACY_METERS,
  isValidAttendanceCoordinates,
  type AttendanceLocation,
} from '@/lib/attendance-location';
import { withActor } from '@/server/db/client';
import { toIso, toIsoOrNull, toNumber } from '@/server/db/values';
import { badRequest, conflict, forbidden, notFound } from '@/server/errors';
import { assertAttendanceManager } from '@/server/auth/guards';
import { listUploadableCourses } from '@/server/services/catalog';
import {
  getAttendanceCodeStatus,
  prepareAttendanceCode,
  validateAttendanceCodeSettings,
  validateSubmittedLocation,
  type AttendanceCodeSettings,
} from '@/server/services/attendance-codes';

/* -------------------------------------------------------------------------- */
/* Mapping & SQL                                                              */
/* -------------------------------------------------------------------------- */

interface AttendanceSessionRow {
  id: string;
  course_id: string;
  course_name: string;
  course_code: string | null;
  academic_year: string;
  semester: number;
  session_date: string | Date;
  start_time: string;
  end_time: string | null;
  topic: string | null;
  programme: string | null;
  level: string | null;
  status: AttendanceSessionStatus;
  has_attendance_code?: boolean;
  location_latitude?: number | null;
  location_longitude?: number | null;
  permitted_radius_meters?: number | null;
  created_by: string;
  creator_name: string | null;
  creator_role: Role | null;
  created_at: unknown;
  updated_at: unknown;
  student_count?: number | string;
  present_count?: number | string;
  absent_count?: number | string;
  late_count?: number | string;
  pending_count?: number | string;
}

interface AttendanceRecordRow {
  id: string;
  session_id: string;
  student_id: string;
  student_name: string | null;
  index_number: string;
  status: AttendanceRecordStatus;
  marked_by: string | null;
  marked_by_name: string | null;
  marked_at: unknown;
  updated_at: unknown;
  distance_from_session_meters?: number | null;
  reported_accuracy_meters?: number | null;
  location_verified_at?: unknown;
  verification_status?: 'not_required' | 'verified' | 'flagged';
  verification_method?: 'QR' | 'CODE' | null;
}

const SELECT_SESSION_BASE = `
  SELECT s.id,
         s.course_id,
         c.course_name,
         c.course_code,
         c.academic_year,
         c.semester,
         s.session_date,
         s.start_time,
         s.end_time,
         s.topic,
         s.programme,
         s.level,
         s.status,
         s.attendance_code_hash IS NOT NULL AS has_attendance_code,
          s.location_latitude,
          s.location_longitude,
          s.permitted_radius_meters,
         s.created_by,
         pd.display_name AS creator_name,
         pd.role AS creator_role,
         s.created_at,
         s.updated_at,
         COUNT(r.id)::int AS student_count,
         COUNT(CASE WHEN r.status = 'present' THEN 1 END)::int AS present_count,
         COUNT(CASE WHEN r.status = 'absent' THEN 1 END)::int AS absent_count,
         COUNT(CASE WHEN r.status = 'late' THEN 1 END)::int AS late_count,
         COUNT(CASE WHEN r.status = 'pending' THEN 1 END)::int AS pending_count
    FROM public.attendance_sessions s
    JOIN public.courses c ON c.id = s.course_id
    LEFT JOIN public.profile_directory pd ON pd.id = s.created_by
    LEFT JOIN public.attendance_records r ON r.session_id = s.id
`;

/**
 * The directory view is not backed by a primary key, so PostgreSQL cannot
 * infer functional dependency from `pd.id`. Every query that groups the
 * session base must group the creator columns too.
 */
const SESSION_GROUP_BY = 'GROUP BY s.id, c.id, pd.id, pd.display_name, pd.role';

function mapSession(row: AttendanceSessionRow): AttendanceSession {
  const dateStr =
    typeof row.session_date === 'string'
      ? row.session_date.slice(0, 10)
      : new Date(row.session_date).toISOString().slice(0, 10);

  const timeStr =
    typeof row.start_time === 'string'
      ? row.start_time.slice(0, 5)
      : String(row.start_time).slice(0, 5);
  const endStr = row.end_time
    ? (typeof row.end_time === 'string' ? row.end_time.slice(0, 5) : String(row.end_time).slice(0, 5))
    : null;

  return {
    id: row.id,
    courseId: row.course_id,
    courseName: row.course_name,
    courseCode: row.course_code,
    academicYear: row.academic_year,
    semester: Number(row.semester),
    sessionDate: dateStr,
    startTime: timeStr,
    endTime: endStr,
    topic: row.topic,
    programme: row.programme,
    level: row.level,
    status: row.status,
    hasAttendanceCode: row.has_attendance_code ?? false,
    locationEnabled: row.location_latitude != null && row.location_longitude != null,
    permittedRadiusMeters: row.location_latitude != null
      ? (row.permitted_radius_meters ?? ATTENDANCE_RADIUS_METERS)
      : null,
    createdBy: row.created_by,
    creatorName: row.creator_name,
    creatorRole: row.creator_role,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    studentCount: toNumber(row.student_count ?? 0),
    presentCount: toNumber(row.present_count ?? 0),
    absentCount: toNumber(row.absent_count ?? 0),
    lateCount: toNumber(row.late_count ?? 0),
    pendingCount: toNumber(row.pending_count ?? 0),
  };
}

function mapRecord(row: AttendanceRecordRow): AttendanceRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    studentId: row.student_id,
    studentName: row.student_name,
    indexNumber: row.index_number,
    status: row.status,
    markedBy: row.marked_by,
    markedByName: row.marked_by_name,
    markedAt: toIsoOrNull(row.marked_at),
    updatedAt: toIso(row.updated_at),
    verificationStatus: row.verification_status ?? 'not_required',
    verificationMethod: row.verification_method ?? null,
    distanceFromSessionMeters: row.distance_from_session_meters ?? null,
    reportedAccuracyMeters: row.reported_accuracy_meters ?? null,
    locationVerifiedAt: toIsoOrNull(row.location_verified_at),
  };
}

/* -------------------------------------------------------------------------- */
/* Operations                                                                 */
/* -------------------------------------------------------------------------- */

export interface CreateSessionInput {
  courseId: string;
  sessionDate: string; // YYYY-MM-DD
  startTime: string;   // HH:mm or HH:mm:ss
  endTime?: string | null;
  topic?: string | null;
  programme?: string | null;
  level?: string | null;
  /**
   * Only honoured for administrators. A course representative can never
   * create a second session for the same course, date and time; the database
   * guard enforces this too.
   */
  allowDuplicate?: boolean;
  codeCheckIn?: AttendanceCodeSettings;
  /** Confirmed classroom fix supplied by an authorized creator. */
  location?: AttendanceLocation | null;
}

export async function createAttendanceSession(
  actor: Actor,
  input: CreateSessionInput,
): Promise<AttendanceSessionWithRecords & { checkInCode?: string; checkInCodeExpiresAt?: string }> {
  if (actor.role === 'student') {
    throw forbidden('Students cannot create or manage attendance.');
  }

  const courseId = input.courseId?.trim();
  if (!courseId) throw badRequest('Please choose a course.');

  await assertAttendanceManager(actor, courseId);

  const sessionDate = input.sessionDate?.trim();
  if (!sessionDate || !/^\d{4}-\d{2}-\d{2}$/.test(sessionDate)) {
    throw badRequest('Please provide a valid session date (YYYY-MM-DD).');
  }

  const startTime = input.startTime?.trim();
  if (!startTime || !/^\d{1,2}:\d{2}(:\d{2})?$/.test(startTime)) {
    throw badRequest('Please provide a valid start time (e.g. 09:00).');
  }
  // Normalise start time to HH:MM:00
  const parts = startTime.split(':');
  const normalisedTime = `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}:00`;
  const endTime = input.endTime?.trim() || null;
  let normalisedEndTime: string | null = null;
  if (endTime) {
    if (!/^\d{1,2}:\d{2}(:\d{2})?$/.test(endTime)) throw badRequest('Please provide a valid finish time (e.g. 11:00).');
    const ep = endTime.split(':');
    normalisedEndTime = `${ep[0].padStart(2,'0')}:${ep[1].padStart(2,'0')}:00`;
  }

  const topic = input.topic?.trim() || null;
  if (topic && topic.length > 300) {
    throw badRequest('Session topic or description must not exceed 300 characters.');
  }
  if (input.codeCheckIn) validateAttendanceCodeSettings(input.codeCheckIn);
  if (input.location) {
    if (!isValidAttendanceCoordinates(input.location)) {
      throw badRequest(LOCATION_MESSAGES.unavailable);
    }
    if (input.location.accuracyMeters > MAX_GPS_ACCURACY_METERS) {
      throw badRequest(LOCATION_MESSAGES.poorAccuracy);
    }
  }
  const generatedCode = input.codeCheckIn ? prepareAttendanceCode() : null;

  // Prevent duplicate attendance sessions for the same course, date, and time
  const isDuplicate = await withActor(actor.id, async (tx) => {
    const res = await tx.query<{ id: string }>(
      `SELECT id FROM public.attendance_sessions
        WHERE course_id = $1 AND session_date = $2 AND start_time = $3`,
      [courseId, sessionDate, normalisedTime],
    );
    return res.rows.length > 0;
  });

  if (isDuplicate && actor.role !== 'admin') {
    throw conflict(
      'An attendance session for this course, date, and time already exists.',
    );
  }

  const programme = input.programme?.trim() || null;
  const level = input.level?.trim() || null;

  const sessionId = await withActor(actor.id, async (tx) => {
    // Authoritative defaults: use explicit session values, else the course offering's stored values.
    const courseDefaults = await tx.query<{ programme: string | null; level: string | null }>(
      `SELECT programme, level FROM public.courses WHERE id = $1`,
      [courseId],
    );
    const programmeValue = programme ?? courseDefaults.rows[0]?.programme ?? null;
    const levelValue = level ?? courseDefaults.rows[0]?.level ?? null;

    const sessionRes = await tx.query<{ id: string }>(
      `INSERT INTO public.attendance_sessions
         (course_id, created_by, session_date, start_time, end_time, topic, programme, level, status,
          attendance_code_hash, attendance_code_salt, attendance_code_created_by,
          attendance_code_created_at,
          attendance_code_expires_at, attendance_late_deadline,
           location_latitude, location_longitude, location_accuracy_meters,
           permitted_radius_meters, school_id)
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, 'draft', $9, $10, $13,
         CASE WHEN $9::text IS NULL THEN NULL ELSE clock_timestamp() END,
         CASE WHEN $9::text IS NULL THEN NULL
              ELSE clock_timestamp() + ($11::integer * interval '1 minute') END,
         CASE WHEN $9::text IS NULL OR $12::integer = 0 THEN NULL
              ELSE clock_timestamp() + (($11::integer + $12::integer) * interval '1 minute') END,
          $14, $15, $16, $17, $18
       )
       RETURNING id`,
      [
        courseId,
        actor.id,
        sessionDate,
        normalisedTime,
        normalisedEndTime,
        topic,
        programmeValue,
        levelValue,
        generatedCode?.hash ?? null,
        generatedCode?.salt ?? null,
        input.codeCheckIn?.durationMinutes ?? 0,
        input.codeCheckIn?.lateMinutes ?? 0,
        generatedCode ? actor.id : null,
         input.location?.latitude ?? null,
         input.location?.longitude ?? null,
         input.location?.accuracyMeters ?? null,
         input.location ? ATTENDANCE_RADIUS_METERS : null,
        actor.schoolId,
      ],
    );
    const sid = sessionRes.rows[0].id;
    if (normalisedEndTime) {
      await tx.query(`UPDATE public.attendance_sessions SET end_time = $2::time WHERE id = $1`, [sid, normalisedEndTime]);
    }

    // Seed pending records for all registered approved students using security-definer helper
    await tx.query(`SELECT public.sync_attendance_session_students($1)`, [sid]);

    // Audit log
    await tx.query(
      `SELECT public.write_audit('attendance.session_created', 'attendance_session', $1, $2, $3)`,
      [
        sid,
        JSON.stringify({
          courseId,
          sessionDate,
          startTime: normalisedTime,
          topic,
          codeCheckInEnabled: Boolean(generatedCode),
          codeDurationMinutes: input.codeCheckIn?.durationMinutes ?? null,
          lateMinutes: input.codeCheckIn?.lateMinutes ?? 0,
          locationEnabled: Boolean(input.location),
          locationAccuracyMeters: input.location?.accuracyMeters ?? null,
          permittedRadiusMeters: input.location ? ATTENDANCE_RADIUS_METERS : null,
        }),
        actor.id,
      ],
    );

    return sid;
  });

  const session = await getAttendanceSession(actor, sessionId);
  if (!generatedCode) return session;
  const codeStatus = await getAttendanceCodeStatus(actor, sessionId);
  return {
    ...session,
    checkInCode: generatedCode.code,
    checkInCodeExpiresAt: codeStatus.expiresAt ?? undefined,
  };
}

export interface AttendanceRegisterContext {
  lecturerName: string | null;
  programme: string | null;
  level: string | null;
  classRepName: string | null;
  classRepContact: string | null;
}

export async function getAttendanceSession(
  actor: Actor,
  sessionId: string,
): Promise<AttendanceSessionWithRecords> {
  const sessionRow = await withActor(actor.id, async (tx) => {
    const res = await tx.query<AttendanceSessionRow>(
      `${SELECT_SESSION_BASE}
        WHERE s.id = $1
        ${SESSION_GROUP_BY}`,
      [sessionId],
    );
    return res.rows[0];
  });

  if (!sessionRow) {
    throw notFound('That attendance session could not be found.');
  }

  // If rep or admin, sync any students who registered after session creation
  if (actor.role === 'admin' || actor.role === 'course_rep') {
    await withActor(actor.id, async (tx) => {
      await tx.query(`SELECT public.sync_attendance_session_students($1)`, [sessionId]);
    });
  }

  // Fetch records
  const records = await withActor(actor.id, async (tx) => {
    const res = await tx.query<AttendanceRecordRow>(
      `SELECT r.id,
              r.session_id,
              r.student_id,
              p.display_name AS student_name,
              p.index_number,
              r.status,
              r.marked_by,
              m.display_name AS marked_by_name,
              r.marked_at,
              r.updated_at,
               r.distance_from_session_meters,
               r.reported_accuracy_meters,
               r.location_verified_at,
               r.verification_status,
               r.verification_method
         FROM public.attendance_records r
         JOIN public.attendance_student_directory() p ON p.id = r.student_id
         LEFT JOIN public.profile_directory m ON m.id = r.marked_by
        WHERE r.session_id = $1
        ORDER BY p.index_number ASC`,
      [sessionId],
    );
    return res.rows.map(mapRecord);
  });

  const session = mapSession(sessionRow);
  return { ...session, records };
}

export async function getAttendanceRegisterContext(
  actor: Actor,
  sessionId: string,
): Promise<AttendanceRegisterContext> {
  // Session load enforces access and syncs enrolled students for managers.
  const session = await getAttendanceSession(actor, sessionId);
  return withActor(actor.id, async (tx) => {
    const courseRes = await tx.query<{ lecturer_name: string | null; programme: string | null; level: string | null }>(
      `SELECT lecturer_name, programme, level FROM public.courses WHERE id = $1`,
      [session.courseId],
    );
    const course = courseRes.rows[0];
    const lecturerName = (course?.lecturer_name ?? '').trim() || session.creatorName || null;

    const pickRep = (row?: { display_name: string | null; email: string | null; phone?: string | null }) => {
      const name = row?.display_name?.trim() || null;
      const phone = row?.phone?.trim() || null;
      const email = row?.email?.trim() || null;
      return { name, contact: phone || email || null };
    };

    let classRepName: string | null = null;
    let classRepContact: string | null = null;
    if (session.creatorRole === 'course_rep') {
      const repRes = await tx.query<{ display_name: string | null; email: string | null; phone: string | null }>(
        `SELECT display_name, email, phone FROM public.profiles WHERE id = $1`,
        [session.createdBy],
      );
      const rep = pickRep(repRes.rows[0]);
      classRepName = rep.name || session.creatorName || null;
      classRepContact = rep.contact;
    } else {
      const repRes = await tx.query<{ display_name: string | null; email: string | null; phone: string | null }>(
        `SELECT p.display_name, p.email, p.phone
           FROM public.course_representatives cr
           JOIN public.profiles p ON p.id = cr.profile_id
          WHERE cr.course_id = $1 AND cr.revoked_at IS NULL
          ORDER BY cr.assigned_at ASC
          LIMIT 1`,
        [session.courseId],
      );
      const rep = pickRep(repRes.rows[0]);
      classRepName = rep.name;
      classRepContact = rep.contact;
    }

    // Authoritative source: explicit session values, then explicit course-offering values.
    const programme = session.programme?.trim() || course?.programme?.trim() || null;
    const level = session.level?.trim() || course?.level?.trim() || null;

    return {
      lecturerName,
      programme,
      level,
      classRepName,
      classRepContact,
    };
  });
}

export async function listAttendanceSessions(
  actor: Actor,
  query: { courseId?: string; status?: AttendanceSessionStatus } = {},
): Promise<AttendanceSession[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const push = (v: unknown): string => {
    params.push(v);
    return `$${params.length}`;
  };

  if (query.courseId) {
    conditions.push(`s.course_id = ${push(query.courseId)}`);
  }
  if (query.status) {
    conditions.push(`s.status = ${push(query.status)}`);
  }

  // Course Rep role constraint: only sessions for their assigned courses
  if (actor.role === 'course_rep') {
    conditions.push(`EXISTS (
      SELECT 1 FROM public.course_representatives cr
       WHERE cr.course_id = s.course_id
         AND cr.profile_id = ${push(actor.id)}
         AND cr.revoked_at IS NULL
    )`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = await withActor(actor.id, async (tx) => {
    const res = await tx.query<AttendanceSessionRow>(
      `${SELECT_SESSION_BASE}
       ${where}
       ${SESSION_GROUP_BY}
       ORDER BY s.session_date DESC, s.start_time DESC`,
      params,
    );
    return res.rows;
  });

  return rows.map(mapSession);
}

export interface UpdateRecordItem {
  studentId: string;
  status: AttendanceRecordStatus;
}

export interface FinalizeAttendanceSummary {
  alreadyFinalized: boolean;
  totalEnrolled: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  autoAbsentCount: number;
}

export async function updateAttendanceRecords(
  actor: Actor,
  sessionId: string,
  records: UpdateRecordItem[],
  finalize = false,
  reason?: string,
): Promise<{
  updatedCount: number;
  status: AttendanceSessionStatus;
  summary?: FinalizeAttendanceSummary;
}> {
  if (actor.role === 'student') {
    throw forbidden('Students cannot create or manage attendance.');
  }

  // First verify session exists and caller may manage attendance for its course
  const sessionRow = await withActor(actor.id, async (tx) => {
    const res = await tx.query<{
      course_id: string;
      status: AttendanceSessionStatus;
      has_attendance_code: boolean;
    }>(
      `SELECT course_id, status, attendance_code_hash IS NOT NULL AS has_attendance_code
         FROM public.attendance_sessions WHERE id = $1`,
      [sessionId],
    );
    return res.rows[0];
  });

  if (!sessionRow) {
    throw notFound('That attendance session could not be found.');
  }

  await assertAttendanceManager(actor, sessionRow.course_id);

  const validRecords = records.filter((rec) =>
    ['pending', 'present', 'absent', 'late'].includes(rec.status),
  );

  let updatedCount = 0;
  let finalizeSummary: FinalizeAttendanceSummary | undefined;
  const correctionReason = reason?.trim() || null;
  if (correctionReason && correctionReason.length > 500) {
    throw badRequest('The correction reason must be 500 characters or fewer.');
  }
  const changes: Array<{
    studentId: string;
    from: AttendanceRecordStatus;
    to: AttendanceRecordStatus;
  }> = [];

  await withActor(actor.id, async (tx) => {
    // Lock session row to serialize against concurrent check-ins and finalization.
    const lockedSession = await tx.query<{ status: AttendanceSessionStatus }>(
      `SELECT status FROM public.attendance_sessions WHERE id = $1 FOR UPDATE`,
      [sessionId],
    );
    const currentSessionStatus = lockedSession.rows[0]?.status ?? sessionRow.status;

    const existing = await tx.query<{
      student_id: string;
      status: AttendanceRecordStatus;
    }>(
      `SELECT student_id, status
         FROM public.attendance_records
        WHERE session_id = $1`,
      [sessionId],
    );
    // The same snapshot drives the correction check and the old -> new audit.
    const previous = new Map(existing.rows.map((row) => [row.student_id, row.status]));
    const corrections = records.filter((record) => {
      const current = previous.get(record.studentId);
      return current !== undefined && current !== 'pending' && current !== record.status;
    });
    if (actor.role === 'course_rep' && corrections.length > 0 && !correctionReason) {
      throw badRequest('Add a reason when correcting an attendance record.');
    }

    for (const rec of validRecords) {
      const from = previous.get(rec.studentId);
      const isPending = rec.status === 'pending';
      // Never overwrite an already-finalized session's records to pending.
      if (finalize && isPending) continue;
      const res = await tx.query(
        `UPDATE public.attendance_records
            SET status = $1,
                marked_by = $2,
                marked_at = CASE WHEN $3::boolean THEN NULL ELSE now() END
          WHERE session_id = $4 AND student_id = $5`,
        [rec.status, isPending ? null : actor.id, isPending, sessionId, rec.studentId],
      );
      updatedCount += res.rowCount;
      if (from && from !== rec.status) {
        changes.push({ studentId: rec.studentId, from, to: rec.status });
      }
    }

    if (finalize) {
      const finalized = await tx.query<{
        already_finalized: boolean;
        total_enrolled: number;
        present_count: number;
        late_count: number;
        absent_count: number;
        auto_absent_count: number;
      }>(`SELECT * FROM public.finalize_attendance_session($1)`, [sessionId]);
      const row = finalized.rows[0];
      finalizeSummary = {
        alreadyFinalized: Boolean(row?.already_finalized),
        totalEnrolled: toNumber(row?.total_enrolled ?? 0),
        presentCount: toNumber(row?.present_count ?? 0),
        lateCount: toNumber(row?.late_count ?? 0),
        absentCount: toNumber(row?.absent_count ?? 0),
        autoAbsentCount: toNumber(row?.auto_absent_count ?? 0),
      };
      updatedCount += finalizeSummary.autoAbsentCount;
    }

    if (!finalize || !finalizeSummary?.alreadyFinalized || changes.length > 0) {
      await tx.query(
        `SELECT public.write_audit(
          $1, 'attendance_session', $2, $3, $4
        )`,
        [
          finalize && !finalizeSummary?.alreadyFinalized
            ? 'attendance.session_finalized'
            : 'attendance.records_updated',
          sessionId,
          JSON.stringify({
            updatedCount,
            finalize,
            finalizedBy: finalize ? actor.id : undefined,
            finalizedAt: finalize ? new Date().toISOString() : undefined,
            totalEnrolled: finalizeSummary?.totalEnrolled,
            presentCount: finalizeSummary?.presentCount,
            lateCount: finalizeSummary?.lateCount,
            absentCount: finalizeSummary?.absentCount,
            autoAbsentCount: finalizeSummary?.autoAbsentCount,
            modifiedStudentIds: records.map((r) => r.studentId),
            correctedStudentIds: corrections.map((record) => record.studentId),
            correctionReason: correctionReason ?? undefined,
            changes,
          }),
          actor.id,
        ],
      );
    } else if (currentSessionStatus === 'finalized') {
      // Idempotent repeat finalization with no record changes: no duplicate audit write.
    }
  });

  const nextStatus = finalize ? 'finalized' : sessionRow.status;
  return { updatedCount, status: nextStatus, summary: finalizeSummary };
}

export async function finalizeAttendanceSession(
  actor: Actor,
  sessionId: string,
): Promise<{
  updatedCount: number;
  status: AttendanceSessionStatus;
  summary: FinalizeAttendanceSummary;
}> {
  const result = await updateAttendanceRecords(actor, sessionId, [], true);
  return {
    updatedCount: result.updatedCount,
    status: result.status,
    summary: result.summary ?? {
      alreadyFinalized: false,
      totalEnrolled: 0,
      presentCount: 0,
      lateCount: 0,
      absentCount: 0,
      autoAbsentCount: 0,
    },
  };
}

export async function deleteAttendanceSession(
  actor: Actor,
  sessionId: string,
): Promise<void> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can permanently delete attendance sessions.');
  }

  await withActor(actor.id, async (tx) => {
    const res = await tx.query<{ id: string; course_id: string }>(
      `DELETE FROM public.attendance_sessions WHERE id = $1 RETURNING id, course_id`,
      [sessionId],
    );
    if (res.rows.length === 0) {
      throw notFound('That attendance session could not be found.');
    }
    await tx.query(
      `SELECT public.write_audit('attendance.session_deleted', 'attendance_session', $1, $2, $3)`,
      [sessionId, JSON.stringify({ courseId: res.rows[0].course_id }), actor.id],
    );
  });
}

/* -------------------------------------------------------------------------- */
/* Student View & Stats                                                       */
/* -------------------------------------------------------------------------- */

export async function getStudentAttendance(
  actor: Actor,
  targetStudentId?: string,
): Promise<{ stats: StudentAttendanceStat; history: StudentAttendanceHistoryItem[] }> {
  const studentId = targetStudentId || actor.id;

  if (actor.role === 'student' && studentId !== actor.id) {
    throw forbidden('Students can only view their own attendance records.');
  }

  const rows = await withActor(actor.id, async (tx) => {
    const res = await tx.query<{
      id: string;
      session_id: string;
      session_date: string | Date;
      start_time: string;
      course_id: string;
      course_name: string;
      course_code: string | null;
      topic: string | null;
      status: AttendanceRecordStatus;
      session_status: AttendanceSessionStatus;
      marked_at: unknown;
    }>(
      `SELECT r.id,
              r.session_id,
              s.session_date,
              s.start_time,
              s.course_id,
              c.course_name,
              c.course_code,
              s.topic,
              r.status,
              s.status AS session_status,
              r.marked_at
         FROM public.attendance_records r
         JOIN public.attendance_sessions s ON s.id = r.session_id
         JOIN public.courses c ON c.id = s.course_id
        WHERE r.student_id = $1
        ORDER BY s.session_date DESC, s.start_time DESC`,
      [studentId],
    );
    return res.rows;
  });

  const history: StudentAttendanceHistoryItem[] = rows.map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    sessionDate:
      typeof r.session_date === 'string'
        ? r.session_date.slice(0, 10)
        : new Date(r.session_date).toISOString().slice(0, 10),
    startTime:
      typeof r.start_time === 'string'
        ? r.start_time.slice(0, 5)
        : String(r.start_time).slice(0, 5),
    courseId: r.course_id,
    courseName: r.course_name,
    courseCode: r.course_code,
    topic: r.topic,
    status: r.status,
    sessionStatus: r.session_status,
    markedAt: toIsoOrNull(r.marked_at),
  }));

  // Calculations:
  // Attendance Percentage = (Present + Late) / Marked Finalized Sessions * 100.
  // Late is also reported separately. Neither draft sessions nor pending
  // records count as absences, and a pending record inside a legacy finalized
  // session is excluded from the denominator rather than counted against the
  // student.
  const finalized = history.filter((h) => h.sessionStatus === 'finalized');
  const markedFinalized = finalized.filter((h) => h.status !== 'pending');
  const totalFinalizedSessions = finalized.length;
  const presentCount = markedFinalized.filter((h) => h.status === 'present').length;
  const absentCount = markedFinalized.filter((h) => h.status === 'absent').length;
  const lateCount = markedFinalized.filter((h) => h.status === 'late').length;
  const markedSessions = markedFinalized.length;

  const attendancePercentage =
    markedSessions > 0
      ? Math.round(((presentCount + lateCount) / markedSessions) * 1000) / 10
      : null;

  const stats: StudentAttendanceStat = {
    totalFinalizedSessions,
    presentCount,
    absentCount,
    lateCount,
    attendancePercentage,
  };

  return { stats, history };
}

/* -------------------------------------------------------------------------- */
/* Course Representative Dashboard Summary                                    */
/* -------------------------------------------------------------------------- */

export async function getCourseRepAttendanceSummary(
  actor: Actor,
): Promise<CourseRepAttendanceSummary> {
  const assignedCourses = await listUploadableCourses(actor);

  // Total students in assigned courses: active registered students
  const totalStudents = await withActor(actor.id, async (tx) => {
    const res = await tx.query<{ count: number | string }>(
      `SELECT count(*)::bigint AS count
         FROM public.attendance_student_directory()`,
    );
    return toNumber(res.rows[0]?.count ?? 0);
  });

  const sessions = await listAttendanceSessions(actor);
  const totalSessions = sessions.length;
  const latestSession = sessions[0] || null;
  const recentSessions = sessions.slice(0, 5);

  return {
    assignedCourses,
    totalStudents,
    totalSessions,
    latestSession,
    recentSessions,
  };
}

/* -------------------------------------------------------------------------- */
/* Administrator Overview                                                     */
/* -------------------------------------------------------------------------- */

export async function getAdminAttendanceOverview(
  actor: Actor,
): Promise<AdminAttendanceOverview> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can view attendance overview.');
  }

  return withActor(actor.id, async (tx) => {
    const sessionsRes = await tx.query<{
      total_sessions: number | string;
      finalized_sessions: number | string;
      draft_sessions: number | string;
    }>(
      `SELECT count(*)::bigint AS total_sessions,
              count(CASE WHEN status = 'finalized' THEN 1 END)::bigint AS finalized_sessions,
              count(CASE WHEN status = 'draft' THEN 1 END)::bigint AS draft_sessions
         FROM public.attendance_sessions`,
    );

    const recordsRes = await tx.query<{
      marked_records: number | string;
      present_records: number | string;
      finalized_records: number | string;
    }>(
      `SELECT count(CASE WHEN r.status <> 'pending' THEN 1 END)::bigint AS marked_records,
              count(CASE WHEN r.status = 'present' AND s.status = 'finalized' THEN 1 END)::bigint AS present_records,
              count(CASE WHEN s.status = 'finalized' THEN 1 END)::bigint AS finalized_records
         FROM public.attendance_records r
         JOIN public.attendance_sessions s ON s.id = r.session_id`,
    );

    const coursesRes = await tx.query<{
      course_id: string;
      course_name: string;
      course_code: string | null;
      session_count: number | string;
      finalized_count: number | string;
      present_count: number | string;
      total_records: number | string;
    }>(
      `SELECT c.id AS course_id,
              c.course_name,
              c.course_code,
              count(DISTINCT s.id)::int AS session_count,
              count(DISTINCT CASE WHEN s.status = 'finalized' THEN s.id END)::int AS finalized_count,
              count(CASE WHEN s.status = 'finalized' AND r.status = 'present' THEN 1 END)::int AS present_count,
              count(CASE WHEN s.status = 'finalized' THEN r.id END)::int AS total_records
         FROM public.courses c
         LEFT JOIN public.attendance_sessions s ON s.course_id = c.id
         LEFT JOIN public.attendance_records r ON r.session_id = s.id
        WHERE c.status = 'active'
        GROUP BY c.id
        ORDER BY c.course_name ASC`,
    );

    const totalSessions = toNumber(sessionsRes.rows[0]?.total_sessions ?? 0);
    const finalizedSessions = toNumber(sessionsRes.rows[0]?.finalized_sessions ?? 0);
    const draftSessions = toNumber(sessionsRes.rows[0]?.draft_sessions ?? 0);
    const totalRecordsMarked = toNumber(recordsRes.rows[0]?.marked_records ?? 0);
    const presentRecords = toNumber(recordsRes.rows[0]?.present_records ?? 0);
    const finalizedRecords = toNumber(recordsRes.rows[0]?.finalized_records ?? 0);

    const overallAttendanceRate =
      finalizedRecords > 0
        ? Math.round((presentRecords / finalizedRecords) * 1000) / 10
        : 0;

    const courseBreakdown = coursesRes.rows.map((cr) => {
      const fRecords = toNumber(cr.total_records);
      const pCount = toNumber(cr.present_count);
      return {
        courseId: cr.course_id,
        courseName: cr.course_name,
        courseCode: cr.course_code,
        sessionCount: toNumber(cr.session_count),
        finalizedCount: toNumber(cr.finalized_count),
        presentCount: pCount,
        totalRecords: fRecords,
        attendancePercentage:
          fRecords > 0 ? Math.round((pCount / fRecords) * 1000) / 10 : 0,
      };
    });

    const recentSessionsRes = await tx.query<AttendanceSessionRow>(
      `${SELECT_SESSION_BASE}
       ${SESSION_GROUP_BY}
       ORDER BY s.session_date DESC, s.start_time DESC
       LIMIT 10`,
    );

    return {
      totalSessions,
      finalizedSessions,
      draftSessions,
      totalRecordsMarked,
      overallAttendanceRate,
      courses: courseBreakdown,
      recentSessions: recentSessionsRes.rows.map(mapSession),
    };
  });
}

/* -------------------------------------------------------------------------- */
/* QR Code Attendance                                                         */
/* -------------------------------------------------------------------------- */

export interface QRTokenResult {
  token: string;
  expiresAt: string;
}

/**
 * Hash a QR token before it is stored or validated.
 *
 * The raw token is only ever returned to the representative's browser and
 * scanned by students. It is never stored in the database.
 */
export function hashQRToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/** Generate a short-lived QR token for an attendance session (rep/admin only). */
export async function generateQRToken(
  actor: Actor,
  sessionId: string,
): Promise<QRTokenResult> {
  const session = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      course_id: string;
      status: AttendanceSessionStatus;
      has_code: boolean;
      code_revoked_at: unknown;
      check_in_deadline: unknown;
    }>(
      `SELECT course_id, status,
              attendance_code_hash IS NOT NULL AS has_code,
              attendance_code_revoked_at AS code_revoked_at,
              COALESCE(attendance_late_deadline, attendance_code_expires_at) AS check_in_deadline
         FROM public.attendance_sessions WHERE id = $1`,
      [sessionId],
    );
    return result.rows[0];
  });
  if (!session) throw notFound('That attendance session could not be found.');
  await assertAttendanceManager(actor, session.course_id);
  if (session.status === 'finalized') {
    throw conflict('A finalized attendance session cannot generate a QR code.');
  }
  if (!session.has_code || session.code_revoked_at) {
    throw conflict('Generate an active attendance code before creating a QR code.');
  }
  if (!session.check_in_deadline || Date.parse(String(session.check_in_deadline)) <= Date.now()) {
    throw conflict('The attendance code has closed. Generate a new code before creating a QR code.');
  }

  const token = randomBytes(32).toString('hex');
  const tokenHash = hashQRToken(token);

  const row = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ expires_at: unknown }>(
      // QR validity is bound to the attendance session/check-in window on the server.
      // Keep the legacy ttl argument for DB signature compatibility; the DB ignores it.
      `SELECT public.generate_attendance_qr_token($1, $2, $3) AS expires_at`,
      [sessionId, tokenHash, 86400],
    );
    return result.rows[0];
  });
  return {
    token,
    expiresAt: new Date(String(row.expires_at)).toISOString(),
  };
}

/**
 * Submit QR-based attendance with mandatory GPS verification.
 * Shares the same validation sequence as manual code check-in.
 */
export interface QRCheckInResult {
  status: AttendanceRecordStatus;
  markedAt: string;
  distanceMeters: number | null;
  verificationStatus: AttendanceVerificationStatus;
  suspicious: boolean;
  verificationMethod: 'QR';
}

export async function submitQRAttendance(
  actor: Actor,
  qrToken: string,
  location: AttendanceLocation | null,
): Promise<QRCheckInResult> {
  if (actor.role !== 'student') {
    throw forbidden('Only students can submit QR attendance.');
  }
  if (!location) {
    throw badRequest(LOCATION_MESSAGES.unavailable);
  }
  validateSubmittedLocation(location);
  const tokenHash = hashQRToken(qrToken);

  return withActor(actor.id, async (tx) => {
    try {
      const submitted = await tx.query<{ status: AttendanceRecordStatus }>(
        `SELECT public.submit_attendance_qr($1, $2, $3, $4) AS status`,
        [tokenHash, location.latitude, location.longitude, location.accuracyMeters],
      );
      const status = submitted.rows[0]?.status;
      if (!status) {
        throw notFound(LOCATION_MESSAGES.sessionClosed);
      }

      // Resolve the session through the SECURITY DEFINER validator: students
      // have no SELECT policy on attendance_qr_tokens, so reading the token
      // table directly would return no row (and lose the marked record).
      const marked = await tx.query<{
        marked_at: unknown;
        distance_from_session_meters: number | null;
        verification_status: AttendanceVerificationStatus;
      }>(
        `SELECT r.marked_at, r.distance_from_session_meters, r.verification_status
           FROM public.attendance_records r
          WHERE r.student_id = $1
            AND r.session_id = (
              SELECT public.validate_attendance_qr_token($2)
            )
          LIMIT 1`,
        [actor.id, tokenHash],
      );
      const verificationStatus = marked.rows[0]?.verification_status ?? 'not_required';
      return {
        status,
        markedAt: toIsoOrNull(marked.rows[0]?.marked_at) ?? new Date().toISOString(),
        distanceMeters: marked.rows[0]?.distance_from_session_meters ?? null,
        verificationStatus,
        suspicious: verificationStatus === 'flagged',
        verificationMethod: 'QR',
      };
    } catch (error) {
      const candidate = error as { code?: string; message?: string };
      const message = candidate.message ?? '';
      if (candidate.code === '23505' || message.includes('attendance already submitted')) {
        throw conflict(LOCATION_MESSAGES.alreadyMarked);
      }
      if (message.includes('session no longer available') || message.includes('invalid or expired QR token')) {
        throw badRequest(LOCATION_MESSAGES.sessionClosed);
      }
      if (message.includes('outside attendance area')) {
        throw forbidden(LOCATION_MESSAGES.outsideRange);
      }
      if (message.includes('location unavailable') || message.includes('invalid location coordinates')) {
        throw badRequest(LOCATION_MESSAGES.unavailable);
      }
      if (message.includes('poor GPS accuracy')) {
        throw badRequest(LOCATION_MESSAGES.poorAccuracy);
      }
      if (message.includes('student not enrolled')) {
        throw forbidden(LOCATION_MESSAGES.notEnrolled);
      }
      if (message.includes('session has no classroom location configured')) {
        throw badRequest('This session has no classroom location configured. Ask your representative to set one.');
      }
      throw error;
    }
  });
}
