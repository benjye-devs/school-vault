import type { Actor } from '@/lib/types';
import { withActor, type Db } from '@/server/db/client';
import { badRequest, conflict, forbidden, notFound } from '@/server/errors';

export interface CourseEnrollment {
  id: string;
  studentId: string;
  studentName: string | null;
  indexNumber: string;
  enrolledOn: string;
}

export interface EnrollmentCandidate {
  id: string;
  displayName: string | null;
  indexNumber: string;
}

function assertAdmin(actor: Actor): void {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can manage course enrollment.');
  }
}

export async function listCourseEnrollments(
  actor: Actor,
  courseId: string,
): Promise<CourseEnrollment[]> {
  assertAdmin(actor);
  return withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      id: string;
      student_id: string;
      student_name: string | null;
      index_number: string;
      enrolled_on: string | Date;
    }>(
      `SELECT e.id, p.id AS student_id, p.display_name AS student_name,
              p.index_number, e.enrolled_on
         FROM public.course_enrollments e
         JOIN public.profiles p ON p.id = e.student_id
        WHERE e.course_id = $1 AND e.withdrawn_on IS NULL
        ORDER BY p.index_number ASC`,
      [courseId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      studentId: row.student_id,
      studentName: row.student_name,
      indexNumber: row.index_number,
      enrolledOn:
        typeof row.enrolled_on === 'string'
          ? row.enrolled_on.slice(0, 10)
          : row.enrolled_on.toISOString().slice(0, 10),
    }));
  });
}

export async function listEnrollmentCandidates(
  actor: Actor,
  courseId: string,
  search: string,
): Promise<EnrollmentCandidate[]> {
  assertAdmin(actor);
  const query = search.trim();
  if (query.length < 2) return [];

  return withActor(actor.id, async (tx) => {
    const result = await tx.query<EnrollmentCandidate>(
      `SELECT p.id, p.display_name, p.index_number
         FROM public.profiles p
        WHERE p.role = 'student'
          AND p.account_status = 'active'
          AND p.registration_status = 'approved'
          AND (p.index_number ILIKE $2 OR p.display_name ILIKE $2)
          AND NOT EXISTS (
            SELECT 1
              FROM public.course_enrollments e
             WHERE e.course_id = $1
               AND e.student_id = p.id
               AND e.withdrawn_on IS NULL
          )
        ORDER BY p.index_number ASC
        LIMIT 25`,
      [courseId, `%${query}%`],
    );
    return result.rows;
  });
}

/**
 * Insert one administrator-approved enrollment inside an existing transaction.
 *
 * Both the roster API and registration approval use this so the same student,
 * course, date and overlap checks apply to every path that creates an
 * enrollment. The caller is responsible for authorising the administrator and
 * for committing or rolling back the transaction.
 */
export async function enrollStudentInTransaction(
  tx: Db,
  actor: Actor,
  courseId: string,
  studentId: string,
  enrolledOn: string,
): Promise<void> {
  const student = await tx.query<{ id: string }>(
    `SELECT id
       FROM public.profiles
      WHERE id = $1
        AND role = 'student'
        AND account_status = 'active'
        AND registration_status = 'approved'`,
    [studentId],
  );
  if (!student.rows[0]) {
    throw notFound('That active, approved student could not be found.');
  }

  const course = await tx.query<{ id: string }>(
    `SELECT id FROM public.courses WHERE id = $1 AND status = 'active'`,
    [courseId],
  );
  if (!course.rows[0]) throw notFound('That active course could not be found.');

  const overlap = await tx.query<{ id: string }>(
    `SELECT id
       FROM public.course_enrollments
      WHERE course_id = $1
        AND student_id = $2
        AND (withdrawn_on IS NULL OR withdrawn_on >= $3::date)
      LIMIT 1`,
    [courseId, studentId, enrolledOn],
  );
  if (overlap.rows[0]) {
    throw conflict('This enrollment overlaps an existing or active enrollment.');
  }

  await tx.query(
    `INSERT INTO public.course_enrollments (course_id, student_id, enrolled_on, created_by)
     VALUES ($1, $2, $3, $4)`,
    [courseId, studentId, enrolledOn, actor.id],
  );
  await tx.query(
    `SELECT public.write_audit(
      'attendance.student_enrolled', 'course_enrollment', $1, $2, $3
    )`,
    [
      studentId,
      JSON.stringify({ courseId, studentId, enrolledOn }),
      actor.id,
    ],
  );
}

export async function enrollStudent(
  actor: Actor,
  courseId: string,
  studentId: string,
  enrolledOn: string,
): Promise<void> {
  assertAdmin(actor);
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(enrolledOn)
    ? new Date(`${enrolledOn}T00:00:00.000Z`)
    : null;
  if (!parsedDate || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== enrolledOn) {
    throw badRequest('Enrollment date must be YYYY-MM-DD.');
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(courseId)) {
    throw badRequest('Choose a valid course.');
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(studentId)) {
    throw badRequest('Choose a valid student.');
  }

  try {
    await withActor(actor.id, async (tx) => {
      await enrollStudentInTransaction(tx, actor, courseId, studentId, enrolledOn);
    });
  } catch (error) {
    if ((error as { code?: string } | null)?.code === '23505') {
      throw conflict('That student is already enrolled in this course.');
    }
    throw error;
  }
}

export interface BulkEnrollmentResult {
  enrolled: number;
  skipped: number;
  failed: number;
  errors: string[];
}

export async function bulkEnrollAllStudents(
  actor: Actor,
  courseIds: string[],
  enrolledOn: string,
): Promise<BulkEnrollmentResult> {
  assertAdmin(actor);

  const ids = [...new Set(courseIds.map((id) => id.trim()))];
  if (ids.length === 0) throw badRequest('Choose at least one course.');
  if (ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
    throw badRequest('Choose valid courses.');
  }
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(enrolledOn)
    ? new Date(`${enrolledOn}T00:00:00.000Z`)
    : null;
  if (!parsedDate || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== enrolledOn) {
    throw badRequest('Enrollment date must be YYYY-MM-DD.');
  }

  let enrolled = 0;
  let skipped = 0;
  let failed = 0;
  const errors: string[] = [];

  await withActor(actor.id, async (tx) => {
    const activeCoursesResult = await tx.query<{ id: string }>(
      `SELECT id FROM public.courses WHERE id = ANY($1::uuid[]) AND status = 'active'`,
      [ids],
    );
    const activeSet = new Set(activeCoursesResult.rows.map((row) => row.id));
    const activeIds = ids.filter((id) => activeSet.has(id));
    for (const id of ids) {
      if (!activeSet.has(id)) {
        failed += 1;
        errors.push(`Course ${id} is not active or could not be found.`);
      }
    }

    if (activeIds.length === 0) return;

    const studentCountResult = await tx.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM public.profiles
        WHERE role = 'student'
          AND account_status = 'active'
          AND registration_status = 'approved'`,
    );
    const totalStudents = Number(studentCountResult.rows[0]?.count ?? 0);

    const insertedResult = await tx.query<{ course_id: string; count: string }>(
      `WITH inserted AS (
         INSERT INTO public.course_enrollments (course_id, student_id, enrolled_on, created_by)
         SELECT c.course_id, p.id, $2::date, $3::uuid
           FROM unnest($1::uuid[]) AS c(course_id)
          CROSS JOIN public.profiles p
          WHERE p.role = 'student'
            AND p.account_status = 'active'
            AND p.registration_status = 'approved'
            AND NOT EXISTS (
                  SELECT 1
                    FROM public.course_enrollments e
                   WHERE e.course_id = c.course_id
                     AND e.student_id = p.id
                     AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= $2::date)
            )
         RETURNING course_id
       )
       SELECT course_id, count(*)::text AS count
         FROM inserted
        GROUP BY course_id`,
      [activeIds, enrolledOn, actor.id],
    );

    const enrolledByCourse = new Map(
      insertedResult.rows.map((row) => [row.course_id, Number(row.count)]),
    );
    for (const courseId of activeIds) {
      const courseEnrolled = enrolledByCourse.get(courseId) ?? 0;
      enrolled += courseEnrolled;
      skipped += Math.max(0, totalStudents - courseEnrolled);

      await tx.query(
        `SELECT public.write_audit('attendance.students_bulk_enrolled', 'course', $1, $2, $3)`,
        [courseId, JSON.stringify({ courseId, enrolledOn, enrolled: courseEnrolled }), actor.id],
      );
    }
  });

  return { enrolled, skipped, failed, errors };
}

export async function withdrawStudentEnrollment(
  actor: Actor,
  enrollmentId: string,
): Promise<void> {
  assertAdmin(actor);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(enrollmentId)) {
    throw badRequest('Choose a valid course enrollment.');
  }

  await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ course_id: string; student_id: string }>(
      `UPDATE public.course_enrollments
          SET withdrawn_on = GREATEST(current_date, enrolled_on)
        WHERE id = $1 AND withdrawn_on IS NULL
        RETURNING course_id, student_id`,
      [enrollmentId],
    );
    const enrollment = result.rows[0];
    if (!enrollment) throw notFound('That active course enrollment could not be found.');

    await tx.query(
      `SELECT public.write_audit(
        'attendance.student_withdrawn', 'course_enrollment', $1, $2, $3
      )`,
      [
        enrollmentId,
        JSON.stringify(enrollment),
        actor.id,
      ],
    );
  });
}
