/**
 * Course catalogue — browse, create, edit, archive and delete courses.
 */
import type { Actor, Course, CourseOverview } from '@/lib/types';
import { withActor } from '@/server/db/client';
import { toNumber } from '@/server/db/values';
import { badRequest, forbidden, notFound } from '@/server/errors';
import { logServerError } from '@/server/logging';
import { getStorage } from '@/server/storage';

interface CourseRow {
  id: string;
  course_code: string | null;
  course_name: string;
  academic_year: string;
  semester: number;
  description: string | null;
  lecturer_name: string | null;
  programme: string | null;
  level: string | null;
  status: 'active' | 'archived';
  material_count?: number | string;
}

function mapCourse(row: CourseRow): Course {
  return {
    id: row.id,
    courseCode: row.course_code,
    courseName: row.course_name,
    academicYear: row.academic_year,
    semester: Number(row.semester),
    description: row.description,
    lecturerName: row.lecturer_name,
    programme: row.programme,
    level: row.level,
    status: row.status,
    materialCount: toNumber(row.material_count ?? 0),
  };
}

const SELECT_COURSE = `
  SELECT c.id, c.course_code, c.course_name, c.academic_year, c.semester,
         c.description, c.lecturer_name, c.programme, c.level, c.status,
         (SELECT count(*) FROM public.materials m
           WHERE m.course_id = c.id AND m.status = 'approved') AS material_count
    FROM public.courses c
`;

export async function listCourses(
  actor: Actor,
  options: { includeArchived?: boolean } = {},
): Promise<Course[]> {
  const includeArchived = options.includeArchived ?? actor.role === 'admin';
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<CourseRow>(
      `${SELECT_COURSE}
        ${includeArchived ? '' : "WHERE c.status = 'active'"}
        ORDER BY c.course_name ASC, c.academic_year DESC, c.semester ASC`,
    );
    return result.rows;
  });
  return rows.map(mapCourse);
}

export async function getCourse(actor: Actor, courseId: string): Promise<Course> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<CourseRow>(`${SELECT_COURSE} WHERE c.id = $1`, [courseId]);
    return result.rows;
  });
  const row = rows[0];
  if (!row) throw notFound('That course could not be found.');
  return mapCourse(row);
}

/**
 * The courses an account is actually entitled to open.
 *
 * Students are scoped to active enrolments, representatives to active course
 * assignments, and administrators retain the whole catalogue. The predicates
 * run inside `withActor`, so the existing row-level security policies still
 * apply to every underlying table.
 */
function courseAccessScope(actor: Actor): { clause: string; params: unknown[] } {
  if (actor.role === 'course_rep') {
    return {
      clause: `EXISTS (
        SELECT 1 FROM public.course_representatives cr
         WHERE cr.course_id = c.id
           AND cr.profile_id = $1
           AND cr.revoked_at IS NULL
      )`,
      params: [actor.id],
    };
  }
  if (actor.role === 'student') {
    return {
      clause: `EXISTS (
        SELECT 1 FROM public.course_enrollments e
         WHERE e.course_id = c.id
           AND e.student_id = $1
           AND e.enrolled_on <= current_date
           AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= current_date)
      )`,
      params: [actor.id],
    };
  }
  return { clause: '', params: [] };
}

async function representativeNamesForCourses(
  actor: Actor,
  courseIds: string[],
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (courseIds.length === 0) return result;

  const rows = await withActor(actor.id, async (tx) => {
    const query = await tx.query<{ course_id: string; display_name: string | null }>(
      `SELECT cr.course_id, d.display_name
         FROM public.course_representatives cr
         JOIN public.profile_directory d ON d.id = cr.profile_id
        WHERE cr.course_id = ANY($1::uuid[])
          AND cr.revoked_at IS NULL
          AND d.display_name IS NOT NULL
        ORDER BY d.display_name ASC`,
      [courseIds],
    );
    return query.rows;
  });

  for (const row of rows) {
    const names = result.get(row.course_id) ?? [];
    if (row.display_name && !names.includes(row.display_name)) names.push(row.display_name);
    result.set(row.course_id, names);
  }
  return result;
}

export async function listMyCourses(actor: Actor): Promise<CourseOverview[]> {
  const scope = courseAccessScope(actor);
  const conditions = actor.role === 'admin' ? [] : ["c.status = 'active'"];
  if (scope.clause) conditions.push(scope.clause);

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<CourseRow>(
      `${SELECT_COURSE}
        ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}
        ORDER BY c.academic_year DESC, c.semester ASC, c.course_name ASC`,
      scope.params,
    );
    return result.rows;
  });

  const courses = rows.map(mapCourse);
  const names = await representativeNamesForCourses(
    actor,
    courses.map((course) => course.id),
  );
  return courses.map((course) => ({
    ...course,
    representativeNames: names.get(course.id) ?? [],
  }));
}

export async function getMyCourse(actor: Actor, courseId: string): Promise<CourseOverview> {
  const scope = courseAccessScope(actor);
  const params = [...scope.params];
  const conditions: string[] = [];
  if (actor.role !== 'admin') conditions.push("c.status = 'active'");
  if (scope.clause) conditions.push(scope.clause);
  params.push(courseId);
  conditions.push(`c.id = $${params.length}`);

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<CourseRow>(
      `${SELECT_COURSE} WHERE ${conditions.join(' AND ')}`,
      params,
    );
    return result.rows;
  });
  const row = rows[0];
  if (!row) throw notFound('That course is not available to your account.');
  const course = mapCourse(row);
  const names = await representativeNamesForCourses(actor, [course.id]);
  return { ...course, representativeNames: names.get(course.id) ?? [] };
}

/** Courses a course representative may upload into. */
export async function listUploadableCourses(actor: Actor): Promise<Course[]> {
  if (actor.role === 'admin') {
    return listCourses(actor, { includeArchived: false });
  }

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<CourseRow>(
      `${SELECT_COURSE}
        JOIN public.course_representatives cr ON cr.course_id = c.id
       WHERE cr.profile_id = $1 AND cr.revoked_at IS NULL AND c.status = 'active'
       ORDER BY c.course_name ASC`,
      [actor.id],
    );
    return result.rows;
  });
  return rows.map(mapCourse);
}

export interface CourseInput {
  courseName: string;
  courseCode?: string | null;
  academicYear: string;
  semester: number;
  description?: string | null;
  lecturerName?: string | null;
  programme?: string | null;
  level?: string | null;
}

export async function createCourse(actor: Actor, input: CourseInput): Promise<Course> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can create courses.');
  }
  const name = input.courseName?.trim();
  if (!name) throw badRequest('Please give the course a name.');
  if (!input.academicYear?.trim()) throw badRequest('Please choose an academic year.');
  if (!Number.isInteger(input.semester) || input.semester < 1 || input.semester > 3) {
    throw badRequest('Please choose a semester.');
  }

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.courses
         (course_code, course_name, academic_year, semester, description, lecturer_name, programme, level, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id`,
      [
        input.courseCode?.trim() || null,
        name,
        input.academicYear.trim(),
        input.semester,
        input.description?.trim() || null,
        input.lecturerName?.trim() || null,
        input.programme?.trim() || null,
        input.level?.trim() || null,
        actor.id,
      ],
    );
    await tx.query(
      `SELECT public.write_audit('course.created', 'course', $1, $2, $3)`,
      [result.rows[0].id, JSON.stringify({ courseName: name }), actor.id],
    );
    return result.rows;
  });

  return getCourse(actor, rows[0].id);
}

export async function updateCourse(
  actor: Actor,
  courseId: string,
  input: Partial<CourseInput>,
): Promise<Course> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can edit courses.');
  }

  const updates: string[] = [];
  const params: unknown[] = [courseId];
  const push = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (input.courseName !== undefined) {
    const name = input.courseName.trim();
    if (!name) throw badRequest('Please give the course a name.');
    updates.push(`course_name = ${push(name)}`);
  }
  if (input.courseCode !== undefined) updates.push(`course_code = ${push(input.courseCode?.trim() || null)}`);
  if (input.academicYear !== undefined) updates.push(`academic_year = ${push(input.academicYear.trim())}`);
  if (input.semester !== undefined) updates.push(`semester = ${push(input.semester)}`);
  if (input.description !== undefined) {
    updates.push(`description = ${push(input.description?.trim() || null)}`);
  }
  if (input.lecturerName !== undefined) {
    updates.push(`lecturer_name = ${push(input.lecturerName?.trim() || null)}`);
  }
  if (input.programme !== undefined) {
    updates.push(`programme = ${push(input.programme?.trim() || null)}`);
  }
  if (input.level !== undefined) {
    updates.push(`level = ${push(input.level?.trim() || null)}`);
  }

  if (updates.length === 0) return getCourse(actor, courseId);

  await withActor(actor.id, async (tx) => {
    await tx.query(`UPDATE public.courses SET ${updates.join(', ')} WHERE id = $1`, params);
    await tx.query(
      `SELECT public.write_audit('course.updated', 'course', $1, $2, $3)`,
      [courseId, JSON.stringify({ fields: Object.keys(input) }), actor.id],
    );
  });

  return getCourse(actor, courseId);
}

export async function setCourseArchived(
  actor: Actor,
  courseId: string,
  archived: boolean,
): Promise<Course> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can archive courses.');
  }

  await withActor(actor.id, async (tx) => {
    await tx.query('UPDATE public.courses SET status = $2 WHERE id = $1', [
      courseId,
      archived ? 'archived' : 'active',
    ]);
    await tx.query(
      `SELECT public.write_audit('course.archived', 'course', $1, $2, $3)`,
      [courseId, JSON.stringify({ archived }), actor.id],
    );
  });

  return getCourse(actor, courseId);
}

/**
 * Delete a course.
 *
 * The materials, representative assignments and requests that point at the
 * course cascade away with it, so the stored files are gathered first and
 * removed from the bucket afterwards. A course with material in it needs the
 * `force` flag, which is what the confirmation dialog on the admin screen sets.
 */
export async function deleteCourse(
  actor: Actor,
  courseId: string,
  options: { force?: boolean } = {},
): Promise<void> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can delete courses.');

  const course = await getCourse(actor, courseId);

  const paths = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ storage_path: string }>(
      'SELECT storage_path FROM public.materials WHERE course_id = $1',
      [courseId],
    );
    return result.rows.map((row) => row.storage_path);
  });

  if (paths.length > 0 && !options.force) {
    throw badRequest(
      `This course still holds ${paths.length} material file${paths.length === 1 ? '' : 's'}. Confirm the deletion to remove the course and its material together.`,
    );
  }

  await withActor(actor.id, async (tx) => {
    // Materials first: the delete policy on that table belongs to administrators.
    await tx.query('DELETE FROM public.materials WHERE course_id = $1', [courseId]);
    await tx.query('DELETE FROM public.courses WHERE id = $1', [courseId]);
    await tx.query(
      `SELECT public.write_audit('course.deleted', 'course', NULL, $1, $2)`,
      [
        JSON.stringify({
          courseName: course.courseName,
          courseCode: course.courseCode,
          academicYear: course.academicYear,
          semester: course.semester,
          materialsRemoved: paths.length,
        }),
        actor.id,
      ],
    );
  });

  const storage = getStorage();
  for (const objectPath of paths) {
    await storage
      .remove(objectPath)
      .catch((error) => logServerError(error, { event: 'storage_remove_failed', context: 'course_delete' }));
  }
}

export interface CatalogFilters {
  academicYears: string[];
  semesters: number[];
  fileTypes: string[];
}

export async function listCatalogFilters(actor: Actor): Promise<CatalogFilters> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      academic_year: string;
      semester: number;
      file_type: string;
    }>(
      `SELECT academic_year, semester, file_type FROM public.materials
        UNION
       SELECT academic_year, semester, NULL::text AS file_type FROM public.courses`,
    );
    return result.rows;
  });

  const years = new Set<string>();
  const semesters = new Set<number>();
  const fileTypes = new Set<string>();
  for (const row of rows) {
    if (row.academic_year) years.add(row.academic_year);
    if (row.semester) semesters.add(Number(row.semester));
    if (row.file_type) fileTypes.add(row.file_type);
  }

  return {
    academicYears: [...years].sort().reverse(),
    semesters: [...semesters].sort((a, b) => a - b),
    fileTypes: [...fileTypes].sort(),
  };
}
