import type { Actor } from '@/lib/types';
import { withActor } from '@/server/db/client';
import { toNumber, toIso } from '@/server/db/values';
import { forbidden } from '@/server/errors';
import { logServerError } from '@/server/logging';
import { getStorage, type StoredObjectMetadata } from '@/server/storage';
import { cachedJson } from '@/server/cache';

export interface DashboardCourse {
  id: string;
  name: string;
  code: string | null;
  academicYear: string;
  semester: number;
  students: number;
  materials: number;
  assignments: number;
  finalizedSessions: number;
  attendanceRate: number | null;
}

export interface DashboardTrendPoint {
  week: string;
  materials: number;
  assignments: number;
  registrations: number;
  present: number;
  absent: number;
  late: number;
}

export interface DashboardActivity {
  id: string;
  kind: 'material' | 'assignment' | 'attendance' | 'admin' | 'view' | 'bookmark' | 'download';
  title: string;
  detail: string;
  href: string;
  occurredAt: string;
}

export interface DashboardStorageFile {
  name: string;
  courseName: string | null;
  bytes: number;
}

export interface DashboardStorage {
  status: 'available' | 'unavailable';
  source: 'supabase' | 'local' | null;
  bytes: number | null;
  fileCount: number | null;
  missingMetadata: number;
  unresolvedReferences: number;
  bucketBreakdown: Array<{ name: string; bytes: number | null; files: number }>;
  largestFiles: DashboardStorageFile[];
}

export interface DashboardInsights {
  courses: DashboardCourse[];
  academicYears: string[];
  semesters: number[];
  trends: DashboardTrendPoint[];
  activity: DashboardActivity[];
  attendance: {
    present: number;
    absent: number;
    late: number;
    rate: number | null;
  };
}

interface CourseRow {
  id: string;
  course_name: string;
  course_code: string | null;
  academic_year: string;
  semester: number | string;
}

interface AggregateRow {
  course_id: string;
  students: number | string;
  materials: number | string;
  assignments: number | string;
  finalized_sessions: number | string;
  present: number | string;
  absent: number | string;
  late: number | string;
}

interface TrendRow {
  week: string;
  materials: number | string;
  assignments: number | string;
  registrations: number | string;
  present: number | string;
  absent: number | string;
  late: number | string;
}

interface ActivityRow {
  id: string;
  kind: DashboardActivity['kind'];
  title: string;
  detail: string;
  href: string;
  occurred_at: unknown;
}

function percentage(attended: number, marked: number): number | null {
  return marked > 0 ? Math.round((attended / marked) * 1000) / 10 : null;
}

function periodWeeks(days: number): string[] {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  const weeks: string[] = [];
  const first = new Date(date);
  first.setUTCDate(first.getUTCDate() - days);
  first.setUTCDate(first.getUTCDate() - (first.getUTCDay() + 6) % 7);
  while (first <= date) {
    weeks.push(first.toISOString().slice(0, 10));
    first.setUTCDate(first.getUTCDate() + 7);
  }
  return weeks;
}

async function loadDashboardInsights(
  actor: Actor,
  options: { days?: number; academicYear?: string; semester?: number } = {},
): Promise<DashboardInsights> {
  const days = [30, 90, 180].includes(options.days ?? 90) ? options.days ?? 90 : 90;

  const result = await withActor(actor.id, async (tx) => {
    let courseQuery: string;
    if (actor.role === 'admin') {
      courseQuery = `SELECT c.id, c.course_name, c.course_code, c.academic_year, c.semester
                       FROM public.courses c
                      WHERE c.status = 'active'`;
    } else if (actor.role === 'course_rep') {
      courseQuery = `SELECT DISTINCT c.id, c.course_name, c.course_code, c.academic_year, c.semester
                       FROM public.courses c
                       JOIN public.course_representatives cr ON cr.course_id = c.id
                      WHERE cr.profile_id = $1 AND cr.revoked_at IS NULL
                        AND c.status = 'active'`;
    } else {
      courseQuery = `SELECT DISTINCT c.id, c.course_name, c.course_code, c.academic_year, c.semester
                       FROM public.courses c
                       JOIN public.course_enrollments e ON e.course_id = c.id
                      WHERE e.student_id = $1
                        AND e.enrolled_on <= current_date
                        AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= current_date)
                        AND c.status = 'active'`;
    }

    const courseResult = await tx.query<CourseRow>(
      `${courseQuery} ORDER BY c.academic_year DESC, c.semester, c.course_name`,
      actor.role === 'admin' ? [] : [actor.id],
    );
    const allCourses = courseResult.rows;
    const courses = allCourses.filter((course) =>
      (!options.academicYear || course.academic_year === options.academicYear)
      && (options.semester === undefined || Number(course.semester) === options.semester),
    );
    const academicYears = [...new Set(allCourses.map((course) => course.academic_year))].sort().reverse();
    const semesters = [...new Set(allCourses.map((course) => Number(course.semester)))].sort();
    const courseIds = courses.map((course) => course.id);

    if (courseIds.length === 0) {
      return {
        courses: [],
        academicYears,
        semesters,
        trends: [],
        activity: [],
        attendance: { present: 0, absent: 0, late: 0 },
      };
    }

    const params: unknown[] = [courseIds];
    if (actor.role === 'student') params.push(actor.id);
    params.push(days);

    const recordsJoin = actor.role === 'student'
      ? 'AND r.student_id = $2'
      : '';
    const activityStudentFilter = actor.role === 'student'
      ? 'AND r.student_id = $2'
      : '';
    const daysParameter = actor.role === 'student' ? '$3' : '$2';

    const aggregateResult = await tx.query<AggregateRow>(
        `WITH enrolled AS (
           SELECT e.course_id, count(DISTINCT e.student_id)::int AS students
             FROM public.course_enrollments e
            WHERE e.course_id = ANY($1::uuid[])
              AND e.enrolled_on <= current_date
              AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= current_date)
            GROUP BY e.course_id
         ), materials AS (
           SELECT m.course_id, count(*)::int AS materials
             FROM public.materials m
            WHERE m.course_id = ANY($1::uuid[]) AND m.status = 'approved'
            GROUP BY m.course_id
         ), assignments AS (
           SELECT a.course_id, count(*)::int AS assignments
             FROM public.assignments a
            WHERE a.course_id = ANY($1::uuid[])
              AND a.status = 'published' AND a.due_on >= current_date
            GROUP BY a.course_id
         ), attendance AS (
           SELECT s.course_id,
                  count(DISTINCT s.id)::int AS finalized_sessions,
                  count(r.id) FILTER (WHERE r.status = 'present')::int AS present,
                  count(r.id) FILTER (WHERE r.status = 'absent')::int AS absent,
                  count(r.id) FILTER (WHERE r.status = 'late')::int AS late
             FROM public.attendance_sessions s
             LEFT JOIN public.attendance_records r
               ON r.session_id = s.id ${recordsJoin}
            WHERE s.course_id = ANY($1::uuid[]) AND s.status = 'finalized'
            GROUP BY s.course_id
         )
         SELECT c.id AS course_id,
                COALESCE(e.students, 0)::int AS students,
                COALESCE(m.materials, 0)::int AS materials,
                COALESCE(a.assignments, 0)::int AS assignments,
                COALESCE(att.finalized_sessions, 0)::int AS finalized_sessions,
                COALESCE(att.present, 0)::int AS present,
                COALESCE(att.absent, 0)::int AS absent,
                COALESCE(att.late, 0)::int AS late
           FROM public.courses c
           LEFT JOIN enrolled e ON e.course_id = c.id
           LEFT JOIN materials m ON m.course_id = c.id
           LEFT JOIN assignments a ON a.course_id = c.id
           LEFT JOIN attendance att ON att.course_id = c.id
          WHERE c.id = ANY($1::uuid[])`,
        actor.role === 'student' ? [courseIds, actor.id] : [courseIds],
      );
    const trendResult = await tx.query<TrendRow>(
        `WITH events AS (
           SELECT date_trunc('week', m.created_at)::date AS week,
                  count(*)::int AS materials, 0::int AS assignments,
                  0::int AS registrations, 0::int AS present,
                  0::int AS absent, 0::int AS late
             FROM public.materials m
            WHERE m.course_id = ANY($1::uuid[])
              AND m.created_at >= now() - (${daysParameter}::int * interval '1 day')
            GROUP BY 1
           UNION ALL
           SELECT date_trunc('week', a.published_at)::date,
                  0, count(*)::int, 0, 0, 0, 0
             FROM public.assignments a
            WHERE a.course_id = ANY($1::uuid[]) AND a.status = 'published'
              AND a.published_at >= now() - (${daysParameter}::int * interval '1 day')
            GROUP BY 1
           ${actor.role === 'admin' ? `
           UNION ALL
           SELECT date_trunc('week', p.created_at)::date,
                  0, 0, count(*)::int, 0, 0, 0
             FROM public.profiles p
            WHERE p.role = 'student'
              AND p.created_at >= now() - (${daysParameter}::int * interval '1 day')
            GROUP BY 1` : ''}
           UNION ALL
           SELECT date_trunc('week', s.session_date)::date, 0, 0, 0,
                  count(r.id) FILTER (WHERE r.status = 'present')::int,
                  count(r.id) FILTER (WHERE r.status = 'absent')::int,
                  count(r.id) FILTER (WHERE r.status = 'late')::int
             FROM public.attendance_sessions s
             JOIN public.attendance_records r ON r.session_id = s.id
            WHERE s.course_id = ANY($1::uuid[]) AND s.status = 'finalized'
              AND s.session_date >= current_date - ${daysParameter}::int
              ${activityStudentFilter}
            GROUP BY 1
         )
         SELECT to_char(week, 'YYYY-MM-DD') AS week,
                sum(materials)::int AS materials,
                sum(assignments)::int AS assignments,
                sum(registrations)::int AS registrations,
                sum(present)::int AS present,
                sum(absent)::int AS absent,
                sum(late)::int AS late
           FROM events
          GROUP BY week
          ORDER BY week`,
        params,
      );
    const activityResult = await tx.query<ActivityRow>(
        `SELECT id, kind, title, detail, href, occurred_at
           FROM (
             SELECT m.id, 'material'::text AS kind, m.title,
                    c.course_name AS detail, '/materials/' || m.id AS href,
                    m.created_at AS occurred_at
               FROM public.materials m
               JOIN public.courses c ON c.id = m.course_id
              WHERE m.course_id = ANY($1::uuid[])
                AND ($2::boolean OR m.status = 'approved')
             UNION ALL
             SELECT a.id, 'assignment', a.title, c.course_name,
                    '/assignments/' || a.id, a.published_at
               FROM public.assignments a
               JOIN public.courses c ON c.id = a.course_id
              WHERE a.course_id = ANY($1::uuid[]) AND a.status = 'published'
             ${actor.role === 'student' ? `
             UNION ALL
             SELECT v.material_id, 'view', m.title, c.course_name,
                    '/materials/' || m.id, v.viewed_at
               FROM public.material_views v
               JOIN public.materials m ON m.id = v.material_id
               JOIN public.courses c ON c.id = m.course_id
              WHERE v.profile_id = $3 AND m.course_id = ANY($1::uuid[])
             UNION ALL
             SELECT b.material_id, 'bookmark', m.title, c.course_name,
                    '/materials/' || m.id, b.created_at
               FROM public.bookmarks b
               JOIN public.materials m ON m.id = b.material_id
               JOIN public.courses c ON c.id = m.course_id
              WHERE b.student_id = $3 AND m.course_id = ANY($1::uuid[])
             UNION ALL
             SELECT d.material_id, 'download', m.title, c.course_name,
                    '/materials/' || m.id, d.created_at
               FROM public.download_events d
               JOIN public.materials m ON m.id = d.material_id
               JOIN public.courses c ON c.id = m.course_id
              WHERE d.student_id = $3 AND m.course_id = ANY($1::uuid[])` : ''}
             UNION ALL
             SELECT s.id, 'attendance', COALESCE(s.topic, 'Attendance session'),
                    c.course_name, '/attendance/' || s.id,
                    s.session_date::timestamp + s.start_time
               FROM public.attendance_sessions s
               JOIN public.courses c ON c.id = s.course_id
               ${actor.role === 'student'
                 ? `JOIN public.attendance_records r ON r.session_id = s.id
                     AND r.student_id = $3`
                 : ''}
              WHERE s.course_id = ANY($1::uuid[])
                ${actor.role === 'student' ? "AND s.status = 'finalized'" : ''}
           ) activity
          ORDER BY occurred_at DESC
          LIMIT 8`,
        [
          courseIds,
          actor.role === 'admin' || actor.role === 'course_rep',
          ...(actor.role === 'student' ? [actor.id] : []),
        ],
      );

    const aggregateById = new Map(aggregateResult.rows.map((row) => [row.course_id, row]));
    const mapNumber = (value: number | string | undefined) => toNumber(value ?? 0);
    const mappedCourses = courses.map((course): DashboardCourse => {
      const row = aggregateById.get(course.id);
      const present = mapNumber(row?.present);
      const late = mapNumber(row?.late);
      const absent = mapNumber(row?.absent);
      return {
        id: course.id,
        name: course.course_name,
        code: course.course_code,
        academicYear: course.academic_year,
        semester: Number(course.semester),
        students: actor.role === 'student' ? 0 : mapNumber(row?.students),
        materials: mapNumber(row?.materials),
        assignments: mapNumber(row?.assignments),
        finalizedSessions: mapNumber(row?.finalized_sessions),
        attendanceRate: percentage(present + late, present + absent + late),
      };
    });

    const trendByWeek = new Map(
      trendResult.rows.map((row) => [row.week, row]),
    );
    const trends = periodWeeks(days).map((week) => {
      const row = trendByWeek.get(week);
      return {
        week,
        materials: mapNumber(row?.materials),
        assignments: mapNumber(row?.assignments),
        registrations: mapNumber(row?.registrations),
        present: mapNumber(row?.present),
        absent: mapNumber(row?.absent),
        late: mapNumber(row?.late),
      };
    });
    const attendance = mappedCourses.reduce(
      (total, course) => {
        const row = aggregateById.get(course.id);
        total.present += mapNumber(row?.present);
        total.absent += mapNumber(row?.absent);
        total.late += mapNumber(row?.late);
        return total;
      },
      { present: 0, absent: 0, late: 0 },
    );

    return {
      courses: mappedCourses,
      academicYears,
      semesters,
      trends,
      activity: activityResult.rows.map((row) => ({
        id: `${row.kind}-${row.id}`,
        kind: row.kind,
        title: row.title,
        detail: row.detail,
        href: row.href,
        occurredAt: toIso(row.occurred_at),
      })),
      attendance,
    };
  });

  const marked = result.attendance.present + result.attendance.absent + result.attendance.late;
  return {
    ...result,
    attendance: {
      ...result.attendance,
      rate: percentage(result.attendance.present + result.attendance.late, marked),
    },
  };
}

export async function getDashboardInsights(
  actor: Actor,
  options: { days?: number; academicYear?: string; semester?: number } = {},
): Promise<DashboardInsights> {
  const days = [30, 90, 180].includes(options.days ?? 90) ? options.days ?? 90 : 90;
  const key = [
    'cv:dash:v1',
    actor.schoolId ?? 'no-school',
    actor.role,
    actor.id,
    String(days),
    options.academicYear ?? 'all',
    options.semester ?? 'all',
  ].join(':');
  return cachedJson(key, 45, () => loadDashboardInsights(actor, { ...options, days }));
}

interface StorageReference {
  storage_path: string;
  original_filename: string;
  file_type: string;
  course_name: string | null;
}

export async function getDashboardStorage(
  actor: Actor,
): Promise<DashboardStorage> {
  if (actor.role !== 'admin' && actor.role !== 'course_rep') {
    throw forbidden('Storage analytics are not available for this account.');
  }

  const storage = getStorage();
  try {
    const coursePredicate = actor.role === 'course_rep'
      ? 'AND public.is_representative_for(m.course_id)'
      : '';
    const assignmentPredicate = actor.role === 'course_rep'
      ? 'AND public.is_representative_for(a.course_id)'
      : '';
    const timetableQuery = actor.role === 'admin'
      ? `UNION ALL
         SELECT t.storage_path, t.original_filename, t.file_type, NULL::text
           FROM public.timetables t
          WHERE t.status <> 'rejected'`
      : '';
    const references = await withActor(actor.id, async (tx) => {
      const result = await tx.query<StorageReference>(
        `SELECT m.storage_path, m.original_filename, m.file_type, c.course_name
           FROM public.materials m
           JOIN public.courses c ON c.id = m.course_id
          WHERE true ${coursePredicate}
         UNION ALL
         SELECT aa.storage_path, aa.original_filename, aa.file_type, c.course_name
           FROM public.assignment_attachments aa
           JOIN public.assignments a ON a.id = aa.assignment_id
           JOIN public.courses c ON c.id = a.course_id
          WHERE true ${assignmentPredicate}
         ${timetableQuery}`,
      );
      return result.rows;
    });

    const uniqueReferences = new Map(
      references.map((reference) => [
        `${storage.bucketName}/${reference.storage_path}`,
        reference,
      ]),
    );
    let objects: StoredObjectMetadata[];
    if (actor.role === 'admin') {
      objects = await storage.listObjects();
    } else {
      objects = [];
      const referenceList = [...uniqueReferences.values()];
      for (let offset = 0; offset < referenceList.length; offset += 8) {
        const batch = referenceList.slice(offset, offset + 8);
        const results = await Promise.all(batch.map(async (reference) => {
          const info = await storage.stat(reference.storage_path);
          return info
            ? {
              bucket: storage.bucketName,
              path: reference.storage_path,
              size: info.size,
              contentType: info.contentType,
            }
            : null;
        }));
        objects.push(...results.filter((object) => object !== null));
      }
    }

    const objectByPath = new Map(objects.map((object) => [`${object.bucket}/${object.path}`, object]));
    const relevantObjects = actor.role === 'admin'
      ? objects
      : [...uniqueReferences.keys()]
        .map((key) => objectByPath.get(key))
        .filter((object) => object !== undefined);
    const missingMetadata = relevantObjects.filter((object) => object.size === null).length;
    const unresolvedReferences = [...uniqueReferences.keys()]
      .filter((key) => !objectByPath.has(key)).length;
    const bytes = relevantObjects.reduce((total, object) => total + (object.size ?? 0), 0);
    const relevantBucket = storage.bucketName;
    const largestFiles = relevantObjects
      .flatMap((object) => {
        if (object.size === null) return [];
        const reference = uniqueReferences.get(`${object.bucket}/${object.path}`);
        return [{
          name: reference?.original_filename ?? object.path.split('/').pop() ?? object.path,
          courseName: reference?.course_name ?? null,
          bytes: object.size,
        }];
      })
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 5);
    const incomplete = missingMetadata > 0
      || (actor.role === 'course_rep' && unresolvedReferences > 0);

    return {
      status: incomplete ? 'unavailable' : 'available',
      source: storage.name,
      bytes: incomplete ? null : bytes,
      fileCount: relevantObjects.length,
      missingMetadata,
      unresolvedReferences,
      bucketBreakdown: relevantObjects.length > 0
        ? [{
          name: relevantBucket,
          bytes: incomplete ? null : bytes,
          files: relevantObjects.length,
        }]
        : [],
      largestFiles,
    };
  } catch (error) {
    logServerError(error, { event: 'dashboard_storage_analytics_unavailable' });
    return {
      status: 'unavailable',
      source: storage.name,
      bytes: null,
      fileCount: null,
      missingMetadata: 0,
      unresolvedReferences: 0,
      bucketBreakdown: [],
      largestFiles: [],
    };
  }
}
