/**
 * Unified academic search.
 *
 * One query string is matched against every kind of academic content the
 * platform holds: materials (slides, notes and PDFs), courses, personal
 * bookmarks, material Q&A and published timetables.
 *
 * Every query runs through `withActor`, so row-level security decides what the
 * caller may see. A student's search can never leak pending submissions, other
 * people's bookmarks or unpublished timetables.
 */
import type { Actor, Course, Material } from '@/lib/types';
import { withActor } from '@/server/db/client';
import { toBoolean, toIso, toIsoOrNull, toNumber } from '@/server/db/values';

export type SearchType = 'all' | 'materials' | 'bookmarks' | 'courses' | 'questions' | 'timetables';

export const SEARCH_TYPES: SearchType[] = [
  'all',
  'materials',
  'courses',
  'questions',
  'timetables',
  'bookmarks',
];

export const SEARCH_TYPE_LABELS: Record<SearchType, string> = {
  all: 'Everything',
  materials: 'Materials',
  courses: 'Courses',
  questions: 'Q&A',
  timetables: 'Timetable',
  bookmarks: 'Bookmarks',
};

interface MaterialRow {
  id: string;
  title: string;
  topic: string | null;
  description: string | null;
  lecturer_name: string | null;
  course_id: string;
  course_name: string;
  course_code: string | null;
  academic_year: string;
  semester: number;
  storage_path: string;
  original_filename: string;
  file_type: string;
  file_size: number | string;
  uploaded_by: string;
  uploader_name: string | null;
  uploader_role: string | null;
  status: string;
  moderation_feedback: string | null;
  approved_by: string | null;
  approved_at: unknown;
  created_at: unknown;
  updated_at: unknown;
  bookmarked?: boolean;
  total_count?: number | string;
}

interface CourseRow {
  id: string;
  course_code: string | null;
  course_name: string;
  academic_year: string;
  semester: number;
  description: string | null;
  lecturer_name: string | null;
  status: string;
  total_count?: number | string;
}

export interface SearchQuestionHit {
  id: string;
  materialId: string;
  materialTitle: string;
  courseName: string;
  courseCode: string | null;
  body: string;
  answerCount: number;
  isResolved: boolean;
  createdAt: string;
}

export interface SearchTimetableHit {
  id: string;
  title: string;
  description: string | null;
  academicYear: string;
  semester: number;
  status: string;
  publishedAt: string | null;
}

export interface GlobalSearchCounts {
  materials: number;
  bookmarks: number;
  courses: number;
  questions: number;
  timetables: number;
  total: number;
}

export interface GlobalSearchResults {
  query: string;
  materials: Material[];
  bookmarks: Material[];
  courses: Course[];
  questions: SearchQuestionHit[];
  timetables: SearchTimetableHit[];
  counts: GlobalSearchCounts;
}

function mapMaterial(row: MaterialRow): Material {
  return {
    id: row.id,
    title: row.title,
    topic: row.topic,
    description: row.description,
    lecturerName: row.lecturer_name,
    courseId: row.course_id,
    courseName: row.course_name,
    courseCode: row.course_code,
    academicYear: row.academic_year,
    semester: Number(row.semester),
    storagePath: row.storage_path,
    originalFilename: row.original_filename,
    fileType: row.file_type,
    fileSize: toNumber(row.file_size),
    uploadedBy: row.uploaded_by,
    uploaderName: row.uploader_name,
    uploaderRole: row.uploader_role as Material['uploaderRole'],
    status: row.status as Material['status'],
    moderationFeedback: row.moderation_feedback,
    approvedBy: row.approved_by,
    approvedAt: toIsoOrNull(row.approved_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    bookmarked: toBoolean(row.bookmarked),
  };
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
    programme: null,
    level: null,
    status: row.status as Course['status'],
  };
}

export function parseSearchType(value: string | null | undefined): SearchType {
  return SEARCH_TYPES.includes(value as SearchType) ? (value as SearchType) : 'all';
}

export async function globalSearch(
  actor: Actor,
  query: string,
  options: { limit?: number; type?: SearchType } = {},
): Promise<GlobalSearchResults> {
  const search = query?.trim() ?? '';
  const type = options.type ?? 'all';
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 50);

  const empty: GlobalSearchResults = {
    query: search,
    materials: [],
    bookmarks: [],
    courses: [],
    questions: [],
    timetables: [],
    counts: { materials: 0, bookmarks: 0, courses: 0, questions: 0, timetables: 0, total: 0 },
  };
  if (!search) return empty;

  const like = `%${search}%`;

  const rows = await withActor(actor.id, async (tx) => {
    // Materials cover lecture slides, notes and PDFs in one table. The window
    // counts are computed before LIMIT, so the tab badges stay exact even when
    // only the first page of hits is returned.
    const materialSelect = `
      SELECT m.id, m.title, m.topic, m.description, m.lecturer_name, m.course_id,
             c.course_name, c.course_code,
             m.academic_year, m.semester, m.storage_path, m.original_filename,
             m.file_type, m.file_size, m.uploaded_by, m.status, m.moderation_feedback,
             m.approved_by, m.approved_at, m.created_at, m.updated_at,
             d.display_name AS uploader_name, d.role AS uploader_role,
             (b.id IS NOT NULL) AS bookmarked,
             count(*) OVER () AS total_count
        FROM public.materials m
        JOIN public.courses c ON c.id = m.course_id
        LEFT JOIN public.profile_directory d ON d.id = m.uploaded_by
        LEFT JOIN public.bookmarks b ON b.material_id = m.id AND b.student_id = $1
       WHERE (
         m.search_vector @@ websearch_to_tsquery('english', $2)
         OR m.title ILIKE $3
         OR coalesce(m.topic, '') ILIKE $3
         OR coalesce(m.description, '') ILIKE $3
         OR m.original_filename ILIKE $3
         OR c.course_name ILIKE $3
         OR coalesce(c.course_code, '') ILIKE $3
         OR coalesce(m.lecturer_name, '') ILIKE $3
       )`;

    const materialResult = await tx.query<MaterialRow>(
      `${materialSelect}
       ORDER BY m.created_at DESC
       LIMIT $4`,
      [actor.id, search, like, limit],
    );

    const bookmarkResult = await tx.query<MaterialRow>(
      `${materialSelect}
         AND b.id IS NOT NULL
       ORDER BY m.created_at DESC
       LIMIT $4`,
      [actor.id, search, like, limit],
    );

    const courseResult = await tx.query<CourseRow>(
      `SELECT c.id, c.course_code, c.course_name, c.academic_year, c.semester,
              c.description, c.lecturer_name, c.status,
              count(*) OVER () AS total_count
         FROM public.courses c
        WHERE c.status = 'active'
          AND (
            c.course_name ILIKE $1
            OR coalesce(c.course_code, '') ILIKE $1
            OR coalesce(c.description, '') ILIKE $1
            OR coalesce(c.lecturer_name, '') ILIKE $1
            OR c.academic_year ILIKE $1
          )
        ORDER BY c.course_name ASC
        LIMIT $2`,
      [like, limit],
    );

    // Questions inherit their material's visibility through RLS. Answer text is
    // included so a discussion can be found by what was said in a reply.
    const questionResult = await tx.query<{
      id: string;
      material_id: string;
      material_title: string;
      course_name: string;
      course_code: string | null;
      body: string;
      is_resolved: boolean;
      created_at: unknown;
      answer_count: number | string;
      total_count: number | string;
    }>(
      `SELECT q.id, q.material_id, m.title AS material_title,
              c.course_name, c.course_code, q.body, q.is_resolved, q.created_at,
              (SELECT count(*) FROM public.material_answers a WHERE a.question_id = q.id)
                AS answer_count,
              count(*) OVER () AS total_count
         FROM public.material_questions q
         JOIN public.materials m ON m.id = q.material_id
         JOIN public.courses c ON c.id = m.course_id
        WHERE q.body ILIKE $1
           OR m.title ILIKE $1
           OR c.course_name ILIKE $1
           OR EXISTS (
             SELECT 1 FROM public.material_answers a
              WHERE a.question_id = q.id AND a.body ILIKE $1
           )
        ORDER BY q.created_at DESC
        LIMIT $2`,
      [like, limit],
    );

    // Published timetable versions only; pending proposals stay private unless
    // the caller uploaded them (the policy decides).
    const timetableResult = await tx.query<{
      id: string;
      title: string;
      description: string | null;
      academic_year: string;
      semester: number;
      status: string;
      published_at: unknown;
      total_count: number | string;
    }>(
      `SELECT t.id, t.title, t.description, t.academic_year, t.semester,
              t.status, t.published_at,
              count(*) OVER () AS total_count
         FROM public.timetables t
        WHERE (
          t.title ILIKE $1
          OR coalesce(t.description, '') ILIKE $1
          OR t.academic_year ILIKE $1
        )
        ORDER BY coalesce(t.published_at, t.created_at) DESC
        LIMIT $2`,
      [like, limit],
    );

    return { materialResult, bookmarkResult, courseResult, questionResult, timetableResult };
  });

  const materialRows = rows.materialResult.rows;
  const materials = materialRows.map(mapMaterial);
  const materialCount = toNumber(materialRows[0]?.total_count ?? 0);

  const bookmarkRows = rows.bookmarkResult.rows;
  const bookmarks = bookmarkRows.map(mapMaterial);
  const bookmarkCount = toNumber(bookmarkRows[0]?.total_count ?? 0);

  const courseRows = rows.courseResult.rows;
  const courses = courseRows.map(mapCourse);
  const courseCount = toNumber(courseRows[0]?.total_count ?? 0);

  const questionRows = rows.questionResult.rows;
  const questions: SearchQuestionHit[] = questionRows.map((row) => ({
    id: row.id,
    materialId: row.material_id,
    materialTitle: row.material_title,
    courseName: row.course_name,
    courseCode: row.course_code,
    body: row.body,
    answerCount: toNumber(row.answer_count),
    isResolved: row.is_resolved,
    createdAt: toIso(row.created_at),
  }));
  const questionCount = toNumber(questionRows[0]?.total_count ?? 0);

  const timetableRows = rows.timetableResult.rows;
  const timetables: SearchTimetableHit[] = timetableRows.map((row) => ({
    id: row.id,
    title: row.title,
    description: row.description,
    academicYear: row.academic_year,
    semester: Number(row.semester),
    status: row.status,
    publishedAt: toIsoOrNull(row.published_at),
  }));
  const timetableCount = toNumber(timetableRows[0]?.total_count ?? 0);

  return {
    query: search,
    materials: type === 'all' || type === 'materials' ? materials : [],
    bookmarks: type === 'bookmarks' ? bookmarks : [],
    courses: type === 'all' || type === 'courses' ? courses : [],
    questions: type === 'all' || type === 'questions' ? questions : [],
    timetables: type === 'all' || type === 'timetables' ? timetables : [],
    counts: {
      materials: materialCount,
      bookmarks: bookmarkCount,
      courses: courseCount,
      questions: questionCount,
      timetables: timetableCount,
      total: materialCount + courseCount + questionCount + timetableCount,
    },
  };
}
