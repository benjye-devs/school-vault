import type { Actor, Course } from '@/lib/types';
import { withActor } from '@/server/db/client';
import { badRequest, forbidden } from '@/server/errors';
import { listUploadableCourses } from '@/server/services/catalog';

export interface AttendanceAnalyticsFilters {
  courseId?: string;
  academicYear?: string;
  semester?: number;
  startDate?: string;
  endDate?: string;
  threshold?: number;
}

export interface AnalyticsStudent {
  studentId: string;
  studentName: string | null;
  indexNumber: string;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  presentSessions: number;
  absentSessions: number;
  lateSessions: number;
  markedSessions: number;
  finalizedSessions: number;
  sessionsAttended: number;
  sessionsMissed: number;
  attendancePercentage: number | null;
}

export interface CourseAnalytics {
  courseId: string;
  courseName: string;
  courseCode: string | null;
  academicYear: string;
  semester: number;
  enrolledStudents: number;
  finalizedSessions: number;
  averageAttendancePercentage: number | null;
  lowAttendanceStudents: number;
  above75Students: number;
}

export interface MonthlyAttendanceTrend {
  month: string;
  finalizedSessions: number;
  presentRecords: number;
  absentRecords: number;
  lateRecords: number;
  averageAttendancePercentage: number | null;
}

export interface AttendanceRegisterSession {
  id: string;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  academicYear: string;
  semester: number;
  sessionDate: string;
  startTime: string;
  topic: string | null;
}

export interface AttendanceRegisterRecord {
  sessionId: string;
  studentId: string;
  courseId: string;
  status: 'present' | 'absent' | 'late' | null;
  verificationMethod: 'QR' | 'CODE' | null;
}

export interface StudentAttendanceHistoryEntry {
  sessionDate: string;
  startTime: string;
  topic: string | null;
  status: 'pending' | 'present' | 'absent' | 'late';
}

export interface AttendanceAnalytics {
  filters: Required<Pick<AttendanceAnalyticsFilters, 'threshold'>> & AttendanceAnalyticsFilters;
  availableCourses: Array<Pick<Course, 'id' | 'courseName' | 'courseCode' | 'academicYear' | 'semester'>>;
  academicYears: string[];
  semesters: number[];
  summary: {
    totalStudents: number;
    averageAttendancePercentage: number | null;
    totalFinalizedSessions: number;
    lowAttendanceStudents: number;
  };
  courses: CourseAnalytics[];
  students: AnalyticsStudent[];
  monthlyTrends: MonthlyAttendanceTrend[];
  register: {
    sessions: AttendanceRegisterSession[];
    records: AttendanceRegisterRecord[];
  };
  generatedAt: string;
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function roundPercent(value: number): number {
  return Math.round(value * 10) / 10;
}

export async function getAttendanceAnalytics(
  actor: Actor,
  input: AttendanceAnalyticsFilters = {},
): Promise<AttendanceAnalytics> {
  if (actor.role === 'student') {
    throw forbidden('Students cannot access attendance analytics.');
  }

  const threshold = input.threshold ?? 75;
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100) {
    throw badRequest('Attendance threshold must be between 1 and 100.');
  }
  if (input.startDate && !isValidDate(input.startDate)) {
    throw badRequest('Start date must be a valid date in YYYY-MM-DD format.');
  }
  if (input.endDate && !isValidDate(input.endDate)) {
    throw badRequest('End date must be a valid date in YYYY-MM-DD format.');
  }
  if (input.startDate && input.endDate && input.startDate > input.endDate) {
    throw badRequest('Start date must be on or before the end date.');
  }
  if (input.academicYear && input.academicYear.length > 20) {
    throw badRequest('Academic year must be 20 characters or fewer.');
  }
  if (input.semester !== undefined && (!Number.isInteger(input.semester) || input.semester < 1 || input.semester > 3)) {
    throw badRequest('Semester must be 1, 2, or 3.');
  }

  const availableCourses = await listUploadableCourses(actor);
  if (input.courseId && !availableCourses.some((course) => course.id === input.courseId)) {
    if (actor.role === 'course_rep') {
      throw forbidden('You can only view analytics for courses assigned to you.');
    }
    throw badRequest('Choose an active course.');
  }

  const coursesInScope = availableCourses.filter((course) =>
    (!input.courseId || course.id === input.courseId)
    && (!input.academicYear || course.academicYear === input.academicYear)
    && (input.semester === undefined || course.semester === input.semester),
  );
  const selectedIds = coursesInScope.map((course) => course.id);
  const params: unknown[] = [selectedIds];
  const push = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  const start = input.startDate ? push(input.startDate) : null;
  const end = input.endDate ? push(input.endDate) : null;
  const datePredicates = [
    ...(start ? [`s.session_date >= ${start}::date`] : []),
    ...(end ? [`s.session_date <= ${end}::date`] : []),
  ];
  const sessionDateWhere = datePredicates.length
    ? `AND ${datePredicates.join(' AND ')}`
    : '';
  const enrollmentOverlap = [
    ...(end ? [`e.enrolled_on <= ${end}::date`] : []),
    ...(start ? [`(e.enrolled_on >= ${start}::date) AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= ${start}::date)`] : []),
  ].join(' AND ');
  const rosterDateWhere = enrollmentOverlap ? `AND ${enrollmentOverlap}` : '';

  const { courseSessionCounts, students, monthlyRows, registerRows } = selectedIds.length === 0
    ? {
      courseSessionCounts: new Map<string, number>(),
      students: [],
      monthlyRows: [],
      registerRows: [],
    }
    : await withActor(actor.id, async (tx) => {
      const sessionCounts = await tx.query<{
        course_id: string;
        finalized_sessions: number | string;
      }>(
        `SELECT s.course_id, count(*)::int AS finalized_sessions
           FROM public.attendance_sessions s
          WHERE s.course_id = ANY($1::uuid[])
            AND s.status = 'finalized'
            ${sessionDateWhere}
          GROUP BY s.course_id`,
        params,
      );

      const studentRows = await tx.query<{
        student_id: string;
        student_name: string | null;
        index_number: string;
        course_id: string;
        course_name: string;
        course_code: string | null;
        present_sessions: number | string;
        absent_sessions: number | string;
        late_sessions: number | string;
        marked_sessions: number | string;
        finalized_sessions: number | string;
      }>(
        `WITH roster AS (
           SELECT DISTINCT e.course_id, e.student_id
             FROM public.course_enrollments e
            WHERE e.course_id = ANY($1::uuid[])
              ${rosterDateWhere}
         )
         SELECT p.id AS student_id, p.display_name AS student_name, p.index_number,
                c.id AS course_id, c.course_name, c.course_code,
                count(DISTINCT s.id) FILTER (WHERE r.status = 'present')::int AS present_sessions,
                count(DISTINCT s.id) FILTER (WHERE r.status = 'absent')::int AS absent_sessions,
                count(DISTINCT s.id) FILTER (WHERE r.status = 'late')::int AS late_sessions,
                count(DISTINCT s.id) FILTER (
                  WHERE r.status IN ('present', 'absent', 'late')
                )::int AS marked_sessions,
                count(DISTINCT s.id)::int AS finalized_sessions
           FROM roster e
           JOIN public.attendance_student_directory() p ON p.id = e.student_id
           JOIN public.courses c ON c.id = e.course_id
           LEFT JOIN public.attendance_sessions s
             ON s.course_id = e.course_id
            AND s.status = 'finalized'
            ${sessionDateWhere}
            AND EXISTS (
              SELECT 1
                FROM public.course_enrollments active_enrollment
               WHERE active_enrollment.course_id = e.course_id
                 AND active_enrollment.student_id = e.student_id
                 AND active_enrollment.enrolled_on <= s.session_date
                 AND (active_enrollment.withdrawn_on IS NULL
                   OR active_enrollment.withdrawn_on >= s.session_date)
            )
           LEFT JOIN public.attendance_records r
             ON r.session_id = s.id
            AND r.student_id = e.student_id
          GROUP BY p.id, p.display_name, p.index_number, c.id
          ORDER BY c.course_name, p.index_number`,
        params,
      );

      const monthly = await tx.query<{
        month: string;
        finalized_sessions: number | string;
        present_records: number | string;
        absent_records: number | string;
        late_records: number | string;
      }>(
        `SELECT to_char(date_trunc('month', s.session_date), 'YYYY-MM') AS month,
                count(DISTINCT s.id)::int AS finalized_sessions,
                count(r.id) FILTER (WHERE r.status = 'present')::int AS present_records,
                count(r.id) FILTER (WHERE r.status = 'absent')::int AS absent_records,
                count(r.id) FILTER (WHERE r.status = 'late')::int AS late_records
           FROM public.attendance_sessions s
           LEFT JOIN public.attendance_records r
             ON r.session_id = s.id
            AND r.status IN ('present', 'absent', 'late')
            AND EXISTS (
              SELECT 1
                FROM public.course_enrollments e
               WHERE e.course_id = s.course_id
                 AND e.student_id = r.student_id
                 AND e.enrolled_on <= s.session_date
                 AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= s.session_date)
            )
          WHERE s.course_id = ANY($1::uuid[])
            AND s.status = 'finalized'
            ${sessionDateWhere}
          GROUP BY date_trunc('month', s.session_date)
          ORDER BY month ASC`,
        params,
      );

      const register = await tx.query<{
        session_id: string;
        course_id: string;
        course_name: string;
        course_code: string | null;
        academic_year: string;
        semester: number | string;
        session_date: string;
        start_time: string;
        topic: string | null;
        student_id: string;
        status: 'present' | 'absent' | 'late' | 'pending' | null;
        verification_method: 'QR' | 'CODE' | null;
      }>(
        `SELECT s.id AS session_id, c.id AS course_id, c.course_name, c.course_code,
                c.academic_year, c.semester, s.session_date, s.start_time, s.topic,
                e.student_id, r.status, r.verification_method
           FROM public.attendance_sessions s
           JOIN public.courses c ON c.id = s.course_id
           JOIN public.course_enrollments e
             ON e.course_id = s.course_id
            AND e.enrolled_on <= s.session_date
            AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= s.session_date)
           JOIN public.attendance_student_directory() p ON p.id = e.student_id
           LEFT JOIN public.attendance_records r
             ON r.session_id = s.id
            AND r.student_id = e.student_id
          WHERE s.course_id = ANY($1::uuid[])
            AND s.status = 'finalized'
            ${sessionDateWhere}
          ORDER BY c.course_name, s.session_date, s.start_time, p.index_number`,
        params,
      );

      const number = (value: number | string) => Number(value);
      return {
        courseSessionCounts: new Map(
          sessionCounts.rows.map((row) => [row.course_id, number(row.finalized_sessions)]),
        ),
        students: studentRows.rows.map((row): AnalyticsStudent => {
          const presentSessions = number(row.present_sessions);
          const absentSessions = number(row.absent_sessions);
          const lateSessions = number(row.late_sessions);
          const markedSessions = number(row.marked_sessions);
          return {
            studentId: row.student_id,
            studentName: row.student_name,
            indexNumber: row.index_number,
            courseId: row.course_id,
            courseName: row.course_name,
            courseCode: row.course_code,
            presentSessions,
            absentSessions,
            lateSessions,
            markedSessions,
            finalizedSessions: number(row.finalized_sessions),
            sessionsAttended: presentSessions + lateSessions,
            sessionsMissed: absentSessions,
            attendancePercentage:
              markedSessions > 0
                ? roundPercent(((presentSessions + lateSessions) / markedSessions) * 100)
                : null,
          };
        }),
        monthlyRows: monthly.rows,
        registerRows: register.rows,
      };
    });

  const courseAnalytics = coursesInScope.map((course): CourseAnalytics => {
    const roster = students.filter((student) => student.courseId === course.id);
    const withAttendance = roster.filter((student) => student.attendancePercentage !== null);
    return {
      courseId: course.id,
      courseName: course.courseName,
      courseCode: course.courseCode,
      academicYear: course.academicYear,
      semester: course.semester,
      enrolledStudents: roster.length,
      finalizedSessions: courseSessionCounts.get(course.id) ?? 0,
      averageAttendancePercentage:
        withAttendance.length > 0
          ? roundPercent(
              withAttendance.reduce(
                (total, student) => total + (student.attendancePercentage ?? 0),
                0,
              ) / withAttendance.length,
            )
          : null,
      lowAttendanceStudents: withAttendance.filter(
        (student) => (student.attendancePercentage ?? 100) < threshold,
      ).length,
      above75Students: withAttendance.filter(
        (student) => (student.attendancePercentage ?? 0) > 75,
      ).length,
    };
  });

  const studentsWithAttendance = students.filter(
    (student) => student.attendancePercentage !== null,
  );
  const averageAttendance = studentsWithAttendance.length > 0
    ? roundPercent(
        studentsWithAttendance.reduce(
          (sum, student) => sum + (student.attendancePercentage ?? 0),
          0,
        ) / studentsWithAttendance.length,
      )
    : null;
  const lowAttendance = students.filter(
    (student) =>
      student.attendancePercentage !== null
      && student.attendancePercentage < threshold,
  );
  const monthlyTrends = monthlyRows.map((row) => {
    const presentRecords = Number(row.present_records);
    const absentRecords = Number(row.absent_records);
    const lateRecords = Number(row.late_records);
    const marked = presentRecords + absentRecords + lateRecords;
    return {
      month: row.month,
      finalizedSessions: Number(row.finalized_sessions),
      presentRecords,
      absentRecords,
      lateRecords,
      averageAttendancePercentage:
        marked > 0 ? roundPercent(((presentRecords + lateRecords) / marked) * 100) : null,
    };
  });

  const sessionsById = new Map<string, AttendanceRegisterSession>();
  const registerRecords = registerRows.map((row) => {
    if (!sessionsById.has(row.session_id)) {
      const course = coursesInScope.find((item) => item.id === row.course_id);
      sessionsById.set(row.session_id, {
        id: row.session_id,
        courseId: row.course_id,
        courseName: row.course_name,
        courseCode: row.course_code,
        academicYear: course?.academicYear ?? '',
        semester: Number(row.semester),
        sessionDate: row.session_date,
        startTime: row.start_time,
        topic: row.topic,
      });
    }
    return {
      sessionId: row.session_id,
      studentId: row.student_id,
      courseId: row.course_id,
      status: row.status === 'present' || row.status === 'absent' || row.status === 'late'
        ? row.status
        : null,
      verificationMethod: row.verification_method ?? null,
    };
  });

  return {
    filters: {
      ...input,
      threshold,
    },
    availableCourses: availableCourses.map((course) => ({
      id: course.id,
      courseName: course.courseName,
      courseCode: course.courseCode,
      academicYear: course.academicYear,
      semester: course.semester,
    })),
    academicYears: [...new Set(availableCourses.map((course) => course.academicYear))].sort().reverse(),
    semesters: [...new Set(availableCourses.map((course) => course.semester))].sort(),
    summary: {
      totalStudents: new Set(students.map((student) => student.studentId)).size,
      averageAttendancePercentage: averageAttendance,
      totalFinalizedSessions: courseAnalytics.reduce(
        (sum, course) => sum + course.finalizedSessions,
        0,
      ),
      lowAttendanceStudents: new Set(lowAttendance.map((student) => student.studentId)).size,
    },
    courses: courseAnalytics,
    students: [...students].sort((a, b) => {
      if (a.attendancePercentage === null) return b.attendancePercentage === null ? 0 : 1;
      if (b.attendancePercentage === null) return -1;
      return a.attendancePercentage - b.attendancePercentage;
    }),
    monthlyTrends,
    register: {
      sessions: [...sessionsById.values()],
      records: registerRecords,
    },
    generatedAt: new Date().toISOString(),
  };
}

export async function getStudentAttendanceAnalyticsHistory(
  actor: Actor,
  studentId: string,
  courseId: string,
  input: AttendanceAnalyticsFilters = {},
): Promise<StudentAttendanceHistoryEntry[]> {
  if (actor.role === 'student') {
    throw forbidden('Students cannot view other students through attendance analytics.');
  }
  const courses = await listUploadableCourses(actor);
  if (!courses.some((course) => course.id === courseId)) {
    throw forbidden('You can only view attendance in courses assigned to you.');
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(studentId)) {
    throw badRequest('Choose a valid student.');
  }
  if (input.startDate && !isValidDate(input.startDate)) {
    throw badRequest('Start date must be a valid date in YYYY-MM-DD format.');
  }
  if (input.endDate && !isValidDate(input.endDate)) {
    throw badRequest('End date must be a valid date in YYYY-MM-DD format.');
  }
  if (input.startDate && input.endDate && input.startDate > input.endDate) {
    throw badRequest('Start date must be on or before the end date.');
  }

  const params: unknown[] = [studentId, courseId];
  const conditions = [
    's.status = \'finalized\'',
    `EXISTS (
      SELECT 1 FROM public.course_enrollments e
       WHERE e.course_id = s.course_id
         AND e.student_id = r.student_id
         AND e.enrolled_on <= s.session_date
         AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= s.session_date)
    )`,
  ];
  if (input.startDate) {
    params.push(input.startDate);
    conditions.push(`s.session_date >= $${params.length}::date`);
  }
  if (input.endDate) {
    params.push(input.endDate);
    conditions.push(`s.session_date <= $${params.length}::date`);
  }

  return withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      session_date: string | Date;
      start_time: string;
      topic: string | null;
      status: StudentAttendanceHistoryEntry['status'];
    }>(
      `SELECT s.session_date, s.start_time, s.topic, r.status
         FROM public.attendance_records r
         JOIN public.attendance_sessions s ON s.id = r.session_id
        WHERE r.student_id = $1 AND s.course_id = $2
          AND ${conditions.join(' AND ')}
        ORDER BY s.session_date DESC, s.start_time DESC`,
      params,
    );
    return result.rows.map((row) => ({
      sessionDate:
        typeof row.session_date === 'string'
          ? row.session_date.slice(0, 10)
          : row.session_date.toISOString().slice(0, 10),
      startTime: row.start_time.slice(0, 5),
      topic: row.topic,
      status: row.status,
    }));
  });
}
