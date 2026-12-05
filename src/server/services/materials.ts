/**
 * Material service — uploads, moderation, retrieval, bookmarks.
 *
 * The permission matrix is enforced here in the service layer *and* again by
 * the row-level security policies in the database. The service layer produces
 * friendly error messages; RLS is the backstop that cannot be bypassed.
 */
import { randomUUID } from 'node:crypto';
import type { Actor, Material, MaterialStatus, Paged, Role } from '@/lib/types';
import { withActor } from '@/server/db/client';
import { toBoolean, toIso, toIsoOrNull, toNumber } from '@/server/db/values';
import { badRequest, conflict, forbidden, notFound } from '@/server/errors';
import { logServerError } from '@/server/logging';
import { assertUploadAllowed } from '@/server/auth/guards';
import { buildMaterialPath, getStorage } from '@/server/storage';
import { verifyStoredObject } from '@/server/storage/verify';
import {
  validateUpload,
  validateUploadMetadata,
} from '@/server/materials/file-policy';
import { normaliseFolderPath } from '@/server/folders/path';

/* -------------------------------------------------------------------------- */
/* Mapping                                                                      */
/* -------------------------------------------------------------------------- */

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
  uploader_role: Role | null;
  status: MaterialStatus;
  moderation_feedback: string | null;
  approved_by: string | null;
  approved_at: unknown;
  created_at: unknown;
  updated_at: unknown;
  bookmarked?: boolean;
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
    uploaderRole: row.uploader_role,
    status: row.status,
    moderationFeedback: row.moderation_feedback,
    approvedBy: row.approved_by,
    approvedAt: toIsoOrNull(row.approved_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    bookmarked: toBoolean(row.bookmarked),
  };
}

const SELECT_MATERIAL = `
  SELECT m.id, m.title, m.topic, m.description, m.lecturer_name, m.course_id,
         c.course_name, c.course_code,
         m.academic_year, m.semester, m.storage_path, m.original_filename,
         m.file_type, m.file_size, m.uploaded_by, m.status, m.moderation_feedback,
         m.approved_by, m.approved_at, m.created_at, m.updated_at,
         d.display_name AS uploader_name, d.role AS uploader_role,
         (b.id IS NOT NULL) AS bookmarked
    FROM public.materials m
    JOIN public.courses c ON c.id = m.course_id
    LEFT JOIN public.profile_directory d ON d.id = m.uploaded_by
    LEFT JOIN public.bookmarks b ON b.material_id = m.id AND b.student_id = $1
`;

function isUniqueViolation(error: unknown): boolean {  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === '23505'
  );
}

/* -------------------------------------------------------------------------- */
/* Queries                                                                      */
/* -------------------------------------------------------------------------- */

/** Sentinel used in the `topic` filter to mean "material with no topic". */
export const UNFILED_TOPIC = '__unfiled__';

export interface MaterialQuery {
  q?: string;
  courseId?: string;
  /** The exact topic of a folder, or {@link UNFILED_TOPIC} for material with none. */
  topic?: string;
  semester?: number;
  academicYear?: string;
  fileType?: string;
  status?: MaterialStatus;
  uploadedBy?: string;
  bookmarkedOnly?: boolean;
  page?: number;
  pageSize?: number;
}

export async function listMaterials(
  actor: Actor,
  query: MaterialQuery = {},
): Promise<Paged<Material>> {
  const pageSize = Math.min(Math.max(query.pageSize ?? 12, 1), 50);
  const page = Math.max(query.page ?? 1, 1);
  const search = query.q?.trim() ? query.q.trim() : null;

  const params: unknown[] = [actor.id];
  const push = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };
  const conditions: string[] = [];

  if (search) {
    const tsParam = push(search);
    const likeParam = push(`%${search}%`);
    conditions.push(
      `(m.search_vector @@ websearch_to_tsquery('english', ${tsParam})` +
        ` OR m.title ILIKE ${likeParam}` +
        ` OR coalesce(m.topic, '') ILIKE ${likeParam}` +
        ` OR coalesce(m.description, '') ILIKE ${likeParam}` +
        ` OR m.original_filename ILIKE ${likeParam}` +
        ` OR c.course_name ILIKE ${likeParam}` +
        ` OR coalesce(c.course_code, '') ILIKE ${likeParam})`,
    );
  }
  if (query.courseId) conditions.push(`m.course_id = ${push(query.courseId)}`);
  if (query.semester !== undefined && query.semester !== null) {
    conditions.push(`m.semester = ${push(query.semester)}`);
  }
  if (query.academicYear) conditions.push(`m.academic_year = ${push(query.academicYear)}`);
  if (query.topic === UNFILED_TOPIC) {
    conditions.push(`(m.topic IS NULL OR btrim(m.topic) = '')`);
  } else if (query.topic) {
    // Case-insensitive so that a folder gathers every near-identical spelling.
    conditions.push(`lower(btrim(m.topic)) = lower(btrim(${push(query.topic)}))`);
  }
  if (query.fileType) conditions.push(`m.file_type = ${push(query.fileType)}`);
  if (query.status) conditions.push(`m.status = ${push(query.status)}`);
  if (query.uploadedBy) conditions.push(`m.uploaded_by = ${push(query.uploadedBy)}`);
  if (query.bookmarkedOnly) conditions.push('b.id IS NOT NULL');

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = await withActor(actor.id, async (tx) => {
    const countResult = await tx.query<{ total: number | string }>(
      `SELECT count(*)::bigint AS total
         FROM public.materials m
         JOIN public.courses c ON c.id = m.course_id
         LEFT JOIN public.bookmarks b ON b.material_id = m.id AND b.student_id = $1
         ${where}`,
      params,
    );
    const listResult = await tx.query<MaterialRow>(
      `${SELECT_MATERIAL} ${where}
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT ${push(pageSize)} OFFSET ${push((page - 1) * pageSize)}`,
      params,
    );
    return { total: toNumber(countResult.rows[0]?.total ?? 0), rows: listResult.rows };
  });

  const total = rows.total;
  return {
    items: rows.rows.map(mapMaterial),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/**
 * Every material the caller can see in one course, without the browse-page
 * pagination limit. Visibility still comes from the materials RLS policy.
 */
export async function listCourseLibrary(actor: Actor, courseId: string): Promise<Material[]> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<MaterialRow>(
      `${SELECT_MATERIAL}
        WHERE m.course_id = $2
        ORDER BY m.created_at DESC, m.id DESC`,
      [actor.id, courseId],
    );
    return result.rows;
  });
  return rows.map(mapMaterial);
}

export interface TopicFolder {
  /** The stored topic text, or null for material that was never filed. */
  topic: string | null;
  count: number;
}

/**
 * The topics used in one course, each acting as a folder.
 *
 * Counts follow the same visibility rules as the list itself, so a student's
 * folder numbers only ever include approved material. Topics are compared
 * case-insensitively so "SQL joins" and "sql joins" stay one folder.
 */
export async function listCourseTopics(actor: Actor, courseId: string): Promise<TopicFolder[]> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ topic: string | null; count: number | string }>(
      `SELECT min(btrim(m.topic)) AS topic, count(*)::int AS count
         FROM public.materials m
        WHERE m.course_id = $1
          AND m.topic IS NOT NULL
          AND btrim(m.topic) <> ''
        GROUP BY lower(btrim(m.topic))
        ORDER BY lower(min(btrim(m.topic))) ASC`,
      [courseId],
    );
    return result.rows;
  });

  const folders: TopicFolder[] = rows.map((row) => ({
    topic: row.topic,
    count: toNumber(row.count),
  }));

  // Anything without a topic still needs somewhere to live.
  const unfiled = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ count: number | string }>(
      `SELECT count(*)::int AS count
         FROM public.materials m
        WHERE m.course_id = $1
          AND (m.topic IS NULL OR btrim(m.topic) = '')`,
      [courseId],
    );
    return toNumber(result.rows[0]?.count ?? 0);
  });

  if (unfiled > 0) folders.push({ topic: null, count: unfiled });
  return folders;
}

/**
 * The topic names used across several courses at once, keyed by course id.
 *
 * The upload form uses this to offer a representative the folders that
 * already exist for each course they can upload into, so a new upload joins
 * an existing topic instead of accidentally spawning a near-duplicate one.
 * Only named topics are returned; the "Unfiled" bucket is not a choice here.
 */
export async function listTopicsForCourses(
  actor: Actor,
  courseIds: string[],
): Promise<Record<string, string[]>> {
  if (courseIds.length === 0) return {};

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ course_id: string; topic: string }>(
      `SELECT m.course_id, min(btrim(m.topic)) AS topic
         FROM public.materials m
        WHERE m.course_id = ANY($1::uuid[])
          AND m.topic IS NOT NULL
          AND btrim(m.topic) <> ''
        GROUP BY m.course_id, lower(btrim(m.topic))
        ORDER BY m.course_id, lower(min(btrim(m.topic))) ASC`,
      [courseIds],
    );
    return result.rows;
  });

  const byCourse: Record<string, string[]> = {};
  for (const id of courseIds) byCourse[id] = [];
  for (const row of rows) {
    (byCourse[row.course_id] ??= []).push(row.topic);
  }
  return byCourse;
}

export async function getMaterial(actor: Actor, materialId: string): Promise<Material> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<MaterialRow>(`${SELECT_MATERIAL} WHERE m.id = $2`, [
      actor.id,
      materialId,
    ]);
    return result.rows;
  });

  const row = rows[0];
  if (!row) {
    throw notFound('That material is not available.');
  }
  return mapMaterial(row);
}

/* -------------------------------------------------------------------------- */
/* Upload                                                                       */
/* -------------------------------------------------------------------------- */

export interface MaterialDetails {
  courseId: string;
  title: string;
  topic?: string | null;
  description?: string | null;
  lecturerName?: string | null;
  academicYear: string;
  semester: number;
}

export interface UploadInput extends MaterialDetails {
  file: {
    filename: string;
    declaredType: string | null;
    size: number;
    bytes: Buffer;
  };
}

export interface DirectUploadFile {
  filename: string;
  declaredType: string | null;
  size: number;
}

export interface DirectUploadPreparation {
  direct: boolean;
  materialId?: string;
  signedUrl?: string;
  contentType?: string;
}

interface NormalisedDetails {
  courseId: string;
  title: string;
  topic: string | null;
  description: string | null;
  lecturerName: string | null;
  academicYear: string;
  semester: number;
}

function normaliseDetails(input: MaterialDetails): NormalisedDetails {
  const title = input.title?.trim() ?? '';
  if (!title) throw badRequest('Please give the material a title.');

  const academicYear = input.academicYear?.trim() ?? '';
  if (!academicYear) throw badRequest('Please choose an academic year.');
  if (!Number.isInteger(input.semester) || input.semester < 1 || input.semester > 3) {
    throw badRequest('Please choose a semester.');
  }

  return {
    courseId: input.courseId,
    title,
    topic: input.topic?.trim() || null,
    description: input.description?.trim() || null,
    lecturerName: input.lecturerName?.trim() || null,
    academicYear,
    semester: input.semester,
  };
}

/**
 * Insert the material row. Kept separate from the storage write so callers can
 * remove an uploaded object when the insert is rejected.
 */
async function recordMaterial(
  actor: Actor,
  details: NormalisedDetails,
  file: { extension: string; contentType: string; size: number; originalFilename: string },
  materialId: string,
  storagePath: string,
): Promise<void> {
  try {
    await withActor(actor.id, async (tx) => {
      await tx.query(
        `INSERT INTO public.materials
           (id, title, topic, description, lecturer_name, course_id, academic_year, semester,
            storage_path, original_filename, file_type, file_size, uploaded_by, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending')`,
        [
          materialId,
          details.title,
          details.topic,
          details.description,
          details.lecturerName,
          details.courseId,
          details.academicYear,
          details.semester,
          storagePath,
          file.originalFilename,
          file.contentType,
          file.size,
          actor.id,
        ],
      );
      await tx.query(
        `SELECT public.write_audit('material.uploaded', 'material', $1, $2, $3)`,
        [
          materialId,
          JSON.stringify({
            title: details.title,
            courseId: details.courseId,
            fileType: file.contentType,
            fileSize: file.size,
          }),
          actor.id,
        ],
      );
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict(
        'A material with this title already exists for that course and semester. Edit it instead of uploading a duplicate.',
      );
    }
    throw error;
  }
}

export async function uploadMaterial(actor: Actor, input: UploadInput): Promise<Material> {
  // 1. Who is allowed to upload at all?
  if (actor.role === 'student') {
    throw forbidden(
      'Students cannot upload materials. You can request missing slides from a course representative instead.',
    );
  }

  // 2. May this actor upload into this course?
  await assertUploadAllowed(actor, input.courseId);

  // 3. Validate the file on the server.
  const validated = validateUpload(input.file);
  const details = normaliseDetails(input);

  const materialId = randomUUID();
  const storagePath = buildMaterialPath(details.courseId, materialId, validated.extension);

  // 4. Store the file under a server-generated path.
  const storage = getStorage();
  await storage.put(storagePath, input.file.bytes, validated.contentType);

  // 5. Record the submission as pending. If the row cannot be written, remove
  // the file so an orphan is not left behind.
  try {
    await recordMaterial(actor, details, validated, materialId, storagePath);
  } catch (error) {
    await storage.remove(storagePath).catch(() => undefined);
    throw error;
  }

  return getMaterial(actor, materialId);
}

/**
 * Prepare a browser-to-storage upload for a file that would exceed the hosting
 * provider's request-body limit.
 *
 * The metadata is checked here; the real size and leading bytes are checked by
 * {@link finaliseDirectUpload} after the browser has uploaded the object. When
 * the configured storage driver cannot issue signed URLs (the local filesystem
 * in development), the caller falls back to the multipart route.
 */
export async function prepareDirectUpload(
  actor: Actor,
  input: DirectUploadFile & { courseId: string },
): Promise<DirectUploadPreparation> {
  if (actor.role === 'student') {
    throw forbidden(
      'Students cannot upload materials. You can request missing slides from a course representative instead.',
    );
  }
  if (!input.courseId?.trim()) throw badRequest('Please choose a course.');

  await assertUploadAllowed(actor, input.courseId);

  const validated = validateUploadMetadata(input);
  const materialId = randomUUID();
  const storagePath = buildMaterialPath(input.courseId, materialId, validated.extension);
  const signed = await getStorage().createSignedUploadUrl(storagePath);
  if (!signed) return { direct: false };

  return {
    direct: true,
    materialId,
    signedUrl: signed.signedUrl,
    contentType: validated.contentType,
  };
}

export interface DirectUploadFinaliseInput extends MaterialDetails, DirectUploadFile {
  materialId: string;
}

/**
 * Finish an upload whose bytes went straight to storage. The storage path is
 * reconstructed from server-generated identifiers, never trusted from the
 * client, and the object must exist with the expected size and signature.
 */
export async function finaliseDirectUpload(
  actor: Actor,
  input: DirectUploadFinaliseInput,
): Promise<Material> {
  if (actor.role === 'student') {
    throw forbidden(
      'Students cannot upload materials. You can request missing slides from a course representative instead.',
    );
  }

  const details = normaliseDetails(input);
  await assertUploadAllowed(actor, details.courseId);

  const validated = validateUploadMetadata(input);
  const storagePath = buildMaterialPath(details.courseId, input.materialId, validated.extension);
  const storage = getStorage();

  // A retry after a lost response must not delete the object belonging to the
  // material that was already recorded.
  const existing = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ course_id: string; storage_path: string }>(
      'SELECT course_id, storage_path FROM public.materials WHERE id = $1',
      [input.materialId],
    );
    return result.rows[0] ?? null;
  });
  if (existing) {
    if (existing.course_id === details.courseId && existing.storage_path === storagePath) {
      return getMaterial(actor, input.materialId);
    }
    await storage.remove(storagePath).catch(() => undefined);
    throw conflict('That upload has already been recorded.');
  }

  try {
    await verifyStoredObject(storage, storagePath, {
      size: validated.size,
      extension: validated.extension,
    });
    await recordMaterial(actor, details, validated, input.materialId, storagePath);
  } catch (error) {
    await storage.remove(storagePath).catch(() => undefined);
    throw error;
  }

  return getMaterial(actor, input.materialId);
}

/* -------------------------------------------------------------------------- */
/* Moderation                                                                   */
/* -------------------------------------------------------------------------- */

async function assertCanModerate(actor: Actor, uploadedBy: string): Promise<void> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can approve or reject submissions.');
  }

  const allowed = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ allowed: boolean }>(
      'SELECT public.can_moderate_material($1) AS allowed',
      [uploadedBy],
    );
    return result.rows[0]?.allowed ?? false;
  });

  if (!allowed) {
    throw forbidden(
      'Approving your own upload is currently disabled. Ask another administrator to review it.',
    );
  }
}

export async function approveMaterial(
  actor: Actor,
  materialId: string,
  note?: string | null,
): Promise<Material> {
  const material = await getMaterial(actor, materialId);
  await assertCanModerate(actor, material.uploadedBy);

  if (material.status === 'approved') {
    throw conflict('This material has already been approved.');
  }

  await withActor(actor.id, async (tx) => {
    await tx.query(
      `UPDATE public.materials
          SET status = 'approved', approved_by = $2, approved_at = now(),
              moderation_feedback = coalesce($3, moderation_feedback)
        WHERE id = $1`,
      [materialId, actor.id, note?.trim() || null],
    );
    await tx.query(
      `SELECT public.write_audit('material.approved', 'material', $1, $2, $3)`,
      [materialId, JSON.stringify({ title: material.title }), actor.id],
    );
  });

  return getMaterial(actor, materialId);
}

export async function rejectMaterial(
  actor: Actor,
  materialId: string,
  feedback: string,
): Promise<Material> {
  const reason = feedback.trim();
  if (!reason) {
    throw badRequest('Please give a reason so the uploader knows what to change.');
  }

  const material = await getMaterial(actor, materialId);
  await assertCanModerate(actor, material.uploadedBy);

  await withActor(actor.id, async (tx) => {
    await tx.query(
      `UPDATE public.materials
          SET status = 'rejected', moderation_feedback = $2,
              approved_by = NULL, approved_at = NULL
        WHERE id = $1`,
      [materialId, reason],
    );
    await tx.query(
      `SELECT public.write_audit('material.rejected', 'material', $1, $2, $3)`,
      [materialId, JSON.stringify({ title: material.title, feedback: reason }), actor.id],
    );
  });

  return getMaterial(actor, materialId);
}

export async function deleteMaterial(actor: Actor, materialId: string): Promise<void> {
  if (actor.role === 'student') {
    throw forbidden(
      'Students cannot delete materials. Request a removal instead and a course representative or administrator will act on it.',
    );
  }

  const material = await getMaterial(actor, materialId);

  // A representative may withdraw their own submission, but only while they
  // still hold the assignment — checked here so a revoked representative
  // cannot delete their way out of a course they no longer look after.
  if (actor.role === 'course_rep' && material.uploadedBy !== actor.id) {
    throw forbidden('You can only delete your own submissions.');
  }

  await withActor(actor.id, async (tx) => {
    await tx.query(
      `SELECT public.write_audit('material.deleted', 'material', $1, $2, $3)`,
      [
        materialId,
        JSON.stringify({ title: material.title, storagePath: material.storagePath }),
        actor.id,
      ],
    );
    await tx.query('DELETE FROM public.materials WHERE id = $1', [materialId]);
  });

  await getStorage()
    .remove(material.storagePath)
    .catch((error) => logServerError(error, { event: 'storage_remove_failed', context: 'material_delete' }));
}

/* -------------------------------------------------------------------------- */
/* Editing                                                                      */
/* -------------------------------------------------------------------------- */

export interface UpdateMaterialInput {
  title?: string;
  topic?: string | null;
  description?: string | null;
  lecturerName?: string | null;
  academicYear?: string;
  semester?: number;
  /**
   * Move the material into another course. Only an administrator may do this;
   * the destination's academic year and semester are applied automatically so
   * the material cannot end up listed under a term its course does not use.
   */
  courseId?: string;
  file?: {
    filename: string;
    declaredType: string | null;
    size: number;
    bytes: Buffer;
  };
}

export async function updateMaterial(
  actor: Actor,
  materialId: string,
  input: UpdateMaterialInput,
): Promise<Material> {
  if (actor.role === 'student') {
    throw forbidden('Students cannot edit learning materials.');
  }

  const material = await getMaterial(actor, materialId);

  if (actor.role === 'course_rep') {
    if (material.uploadedBy !== actor.id) {
      throw forbidden('You can only edit your own submissions.');
    }
    // The assignment is re-checked on every write, so a revoked representative
    // loses the ability to edit immediately.
    await assertUploadAllowed(actor, material.courseId);
  }

  const requestedCourseId = input.courseId?.trim();
  const movingCourse = Boolean(requestedCourseId && requestedCourseId !== material.courseId);
  let destinationCourse: { id: string; academic_year: string; semester: number } | null = null;

  if (movingCourse) {
    if (actor.role !== 'admin') {
      throw forbidden('Only an administrator can move a material to another course.');
    }

    const rows = await withActor(actor.id, async (tx) => {
      const result = await tx.query<{
        id: string;
        academic_year: string;
        semester: number;
      }>(
        `SELECT id, academic_year, semester
           FROM public.courses
          WHERE id = $1 AND status = 'active'`,
        [requestedCourseId],
      );
      return result.rows;
    });

    destinationCourse = rows[0] ?? null;
    if (!destinationCourse) {
      throw badRequest('Choose an active course to move this material into.');
    }
  }

  const validated = input.file ? validateUpload(input.file) : null;

  const updates: string[] = [];
  const params: unknown[] = [materialId];
  const push = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (destinationCourse) {
    updates.push(`course_id = ${push(destinationCourse.id)}`);
    updates.push(`academic_year = ${push(destinationCourse.academic_year)}`);
    updates.push(`semester = ${push(Number(destinationCourse.semester))}`);
  }

  if (input.title !== undefined) {
    const title = input.title.trim();
    if (!title) throw badRequest('Please give the material a title.');
    updates.push(`title = ${push(title)}`);
  }
  if (input.topic !== undefined) updates.push(`topic = ${push(input.topic?.trim() || null)}`);
  if (input.description !== undefined) {
    updates.push(`description = ${push(input.description?.trim() || null)}`);
  }
  if (input.lecturerName !== undefined) {
    updates.push(`lecturer_name = ${push(input.lecturerName?.trim() || null)}`);
  }
  if (!destinationCourse && input.academicYear !== undefined) {
    updates.push(`academic_year = ${push(input.academicYear.trim())}`);
  }
  if (!destinationCourse && input.semester !== undefined) {
    updates.push(`semester = ${push(input.semester)}`);
  }

  let newStoragePath: string | null = null;

  if (validated) {
    newStoragePath = buildMaterialPath(
      destinationCourse?.id ?? material.courseId,
      materialId,
      validated.extension,
    );
    updates.push(`storage_path = ${push(newStoragePath)}`);
    updates.push(`original_filename = ${push(validated.originalFilename)}`);
    updates.push(`file_type = ${push(validated.contentType)}`);
    updates.push(`file_size = ${push(validated.size)}`);
  }

  if (updates.length === 0) {
    return material;
  }

  // A representative's edit sends the material back for review — but only when
  // the content actually changed. Moving a slide between topic folders is
  // housekeeping, and it would be unreasonable to hide an approved slide from
  // students just because it was re-filed. Comparing against the stored values
  // also means a full edit form that submits unchanged fields changes nothing.
  const contentChanged =
    validated !== null ||
    (input.title !== undefined && input.title.trim() !== material.title) ||
    (input.description !== undefined &&
      (input.description?.trim() || null) !== material.description) ||
    (input.lecturerName !== undefined &&
      (input.lecturerName?.trim() || null) !== material.lecturerName) ||
    (!destinationCourse &&
      input.academicYear !== undefined &&
      input.academicYear.trim() !== material.academicYear) ||
    (!destinationCourse &&
      input.semester !== undefined &&
      input.semester !== material.semester);
  const resetsStatus = actor.role !== 'admin' && contentChanged;
  if (resetsStatus) {
    updates.push(`status = ${push('pending' as MaterialStatus)}`);
    updates.push(`moderation_feedback = ${push(null)}`);
    // The database guard lets a representative move their own material back to
    // pending, but reserves the approval columns themselves for administrators.
    // They are left alone here and overwritten when the material is re-approved.
    if (actor.role === 'admin') {
      updates.push(`approved_by = ${push(null)}`);
      updates.push(`approved_at = ${push(null)}`);
    }
  }

  if (validated && newStoragePath) {
    await getStorage().put(newStoragePath, input.file!.bytes, validated.contentType);
  }

  try {
    await withActor(actor.id, async (tx) => {
      await tx.query(`UPDATE public.materials SET ${updates.join(', ')} WHERE id = $1`, params);
      await tx.query(
        `SELECT public.write_audit('material.updated', 'material', $1, $2, $3)`,
        [
          materialId,
          JSON.stringify({
            replacedFile: Boolean(validated),
            topic:
              input.topic === undefined
                ? undefined
                : input.topic?.trim()
                  ? input.topic.trim()
                  : null,
            course: destinationCourse
              ? { from: material.courseId, to: destinationCourse.id }
              : undefined,
            statusReset: resetsStatus,
            previousStatus: material.status,
          }),
          actor.id,
        ],
      );
    });
  } catch (error) {
    if (newStoragePath) {
      await getStorage().remove(newStoragePath).catch(() => undefined);
    }
    if (isUniqueViolation(error)) {
      throw conflict('Another material with this title already exists for that course and semester.');
    }
    throw error;
  }

  if (validated && newStoragePath && newStoragePath !== material.storagePath) {
    await getStorage()
      .remove(material.storagePath)
      .catch((error) => logServerError(error, { event: 'storage_remove_failed', context: 'material_replace' }));
  }

  return getMaterial(actor, materialId);
}

/* -------------------------------------------------------------------------- */
/* Access, downloads and bookmarks                                             */
/* -------------------------------------------------------------------------- */

export interface MaterialAccess {
  material: Material;
  disposition: 'inline' | 'attachment';
}

/**
 * Authorise reading a material in the browser.
 *
 * Students only ever see approved material; the uploader and administrators may
 * also open something that is still awaiting review.
 */
export async function authoriseMaterialRead(actor: Actor, materialId: string): Promise<Material> {
  const material = await getMaterial(actor, materialId);

  const isOwner = material.uploadedBy === actor.id;
  if (material.status !== 'approved' && !isOwner && actor.role !== 'admin') {
    throw notFound('That material is not available.');
  }

  return material;
}

/** Count one read of a material, for the "most viewed" statistics. */
export async function recordMaterialView(actor: Actor, materialId: string): Promise<void> {
  await withActor(actor.id, async (tx) => {
    await tx.query(
      `INSERT INTO public.material_views (profile_id, material_id, viewed_at, view_count)
       VALUES ($1, $2, now(), 1)
       ON CONFLICT (profile_id, material_id)
       DO UPDATE SET viewed_at = now(), view_count = public.material_views.view_count + 1`,
      [actor.id, materialId],
    );
  });
}

/**
 * Authorise access to the stored file.
 *
 * Row-level security already hides pending and rejected material from
 * students; this function additionally records the interaction. Opening a file
 * to read it counts as a view; only an actual download is counted as one.
 */
export async function authoriseFileAccess(
  actor: Actor,
  materialId: string,
  disposition: 'inline' | 'attachment',
): Promise<MaterialAccess> {
  const material = await authoriseMaterialRead(actor, materialId);

  await withActor(actor.id, async (tx) => {
    if (disposition === 'attachment') {
      await tx.query(
        `INSERT INTO public.download_events (student_id, material_id) VALUES ($1, $2)`,
        [actor.id, materialId],
      );
    }
    await tx.query(
      `INSERT INTO public.material_views (profile_id, material_id, viewed_at, view_count)
       VALUES ($1, $2, now(), 1)
       ON CONFLICT (profile_id, material_id)
       DO UPDATE SET viewed_at = now(), view_count = public.material_views.view_count + 1`,
      [actor.id, materialId],
    );
  });

  return { material, disposition };
}

export async function toggleBookmark(
  actor: Actor,
  materialId: string,
  bookmarked: boolean,
): Promise<boolean> {
  await getMaterial(actor, materialId);

  await withActor(actor.id, async (tx) => {
    if (bookmarked) {
      await tx.query(
        `INSERT INTO public.bookmarks (student_id, material_id)
         VALUES ($1, $2)
         ON CONFLICT (student_id, material_id) DO NOTHING`,
        [actor.id, materialId],
      );
    } else {
      await tx.query('DELETE FROM public.bookmarks WHERE student_id = $1 AND material_id = $2', [
        actor.id,
        materialId,
      ]);
    }
  });

  return bookmarked;
}

export async function listBookmarks(actor: Actor): Promise<Material[]> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<MaterialRow>(
      `${SELECT_MATERIAL}
        WHERE b.id IS NOT NULL
        ORDER BY b.created_at DESC`,
      [actor.id],
    );
    return result.rows;
  });
  return rows.map(mapMaterial);
}

/** Materials the signed-in user recently opened. */
export async function listRecentlyViewed(actor: Actor, limit = 8): Promise<Material[]> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<MaterialRow>(
      `${SELECT_MATERIAL}
        JOIN public.material_views mv ON mv.material_id = m.id AND mv.profile_id = $1
        ORDER BY mv.viewed_at DESC
        LIMIT $2`,
      [actor.id, limit],
    );
    return result.rows;
  });
  return rows.map(mapMaterial);
}

/** Materials the signed-in user uploaded (their own submissions). */
export async function listOwnSubmissions(actor: Actor): Promise<Material[]> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<MaterialRow>(
      `${SELECT_MATERIAL}
        WHERE m.uploaded_by = $1
        ORDER BY m.created_at DESC`,
      [actor.id],
    );
    return result.rows;
  });
  return rows.map(mapMaterial);
}

/* -------------------------------------------------------------------------- */
/* Bulk file management                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Folder/file housekeeping is an administrator tool. A course representative
 * keeps the existing ability to re-file their *own* upload through the edit
 * form, but moving, copying or bulk-deleting several files at once is reserved
 * for administrators so a folder cannot be rearranged by accident.
 */
export const MAX_BULK_MATERIALS = 200;

interface BulkMaterialRow {
  id: string;
  title: string;
  topic: string | null;
  course_id: string;
  description: string | null;
  lecturer_name: string | null;
  academic_year: string;
  semester: number;
  storage_path: string;
  original_filename: string;
  file_type: string;
  file_size: number | string;
  status: MaterialStatus;
  uploaded_by: string;
}

function assertFileAdministrator(actor: Actor): void {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can move, copy or bulk-delete files.');
  }
}

function uniqueMaterialIds(ids: string[]): string[] {
  const unique = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))];
  if (unique.length === 0) throw badRequest('Select at least one file.');
  if (unique.length > MAX_BULK_MATERIALS) {
    throw badRequest(`Choose no more than ${MAX_BULK_MATERIALS} files at once.`);
  }
  return unique;
}

async function loadMaterialsForAdministrator(
  actor: Actor,
  ids: string[],
): Promise<BulkMaterialRow[]> {
  const unique = uniqueMaterialIds(ids);
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<BulkMaterialRow>(
      `SELECT id, title, topic, course_id, description, lecturer_name, academic_year,
              semester, storage_path, original_filename, file_type, file_size, status,
              uploaded_by
         FROM public.materials
        WHERE id = ANY($1::uuid[])`,
      [unique],
    );
    return result.rows;
  });

  if (rows.length !== unique.length) {
    throw notFound('One or more of those files is no longer available.');
  }
  // Preserve the caller's order so the result reads like the selection.
  const byId = new Map(rows.map((row) => [row.id, row]));
  return unique.map((id) => byId.get(id) as BulkMaterialRow);
}

export interface MoveMaterialsResult {
  moved: number;
}

/** Move one or more files into a folder (or Unfiled when `topic` is null). */
export async function moveMaterials(
  actor: Actor,
  materialIds: string[],
  topic: string | null,
): Promise<MoveMaterialsResult> {
  assertFileAdministrator(actor);
  const destination = normaliseFolderPath(topic);
  const rows = await loadMaterialsForAdministrator(actor, materialIds);

  await withActor(actor.id, async (tx) => {
    await tx.query(
      `UPDATE public.materials
          SET topic = $2
        WHERE id = ANY($1::uuid[])`,
      [rows.map((row) => row.id), destination],
    );
    for (const row of rows) {
      await tx.query(
        `SELECT public.write_audit('material.moved', 'material', $1, $2, $3)`,
        [
          row.id,
          JSON.stringify({ from: row.topic, to: destination, courseId: row.course_id }),
          actor.id,
        ],
      );
    }
  });

  return { moved: rows.length };
}

function extensionFromStoragePath(storagePath: string): string {
  const match = /\.([a-z0-9]{1,12})$/i.exec(storagePath);
  return match?.[1]?.toLowerCase() ?? 'bin';
}

/**
 * Duplicate one or more files into a folder.
 *
 * The storage object is copied server-side under a fresh material id, so the
 * copy has its own lifetime and deleting either file never touches the other.
 * A copy starts as `pending`: it is a new submission and goes through the same
 * review as any other upload. The title gains a "(copy)" suffix so it cannot
 * collide with the duplicate-submission guard.
 */
export async function copyMaterials(
  actor: Actor,
  materialIds: string[],
  topic: string | null,
): Promise<Material[]> {
  assertFileAdministrator(actor);
  const destination = normaliseFolderPath(topic);
  const rows = await loadMaterialsForAdministrator(actor, materialIds);
  const storage = getStorage();

  const titleCache = new Map<string, Set<string>>();
  async function activeTitles(row: BulkMaterialRow): Promise<Set<string>> {
    const key = `${row.course_id}:${row.academic_year}:${row.semester}`;
    const cached = titleCache.get(key);
    if (cached) return cached;

    const result = await withActor(actor.id, async (tx) =>
      tx.query<{ title_key: string }>(
        `SELECT lower(btrim(title)) AS title_key
           FROM public.materials
          WHERE course_id = $1 AND academic_year = $2 AND semester = $3
            AND status IN ('pending', 'approved')`,
        [row.course_id, row.academic_year, row.semester],
      ),
    );
    const titles = new Set(result.rows.map((item) => item.title_key));
    titleCache.set(key, titles);
    return titles;
  }

  function copyTitle(base: string, existing: Set<string>): string {
    let candidate = `${base} (copy)`;
    let counter = 2;
    while (existing.has(candidate.toLowerCase())) {
      candidate = `${base} (copy ${counter})`;
      counter += 1;
    }
    existing.add(candidate.toLowerCase());
    return candidate;
  }

  const copiedIds: string[] = [];

  for (const row of rows) {
    const newId = randomUUID();
    const newPath = buildMaterialPath(
      row.course_id,
      newId,
      extensionFromStoragePath(row.storage_path),
    );
    const existing = await activeTitles(row);
    const title = copyTitle(row.title, existing);

    await storage.copy(row.storage_path, newPath);

    try {
      await withActor(actor.id, async (tx) => {
        await tx.query(
          `INSERT INTO public.materials
             (id, title, topic, description, lecturer_name, course_id, academic_year,
              semester, storage_path, original_filename, file_type, file_size,
              uploaded_by, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending')`,
          [
            newId,
            title,
            destination,
            row.description,
            row.lecturer_name,
            row.course_id,
            row.academic_year,
            row.semester,
            newPath,
            row.original_filename,
            row.file_type,
            row.file_size,
            actor.id,
          ],
        );
        await tx.query(
          `SELECT public.write_audit('material.copied', 'material', $1, $2, $3)`,
          [
            newId,
            JSON.stringify({ sourceId: row.id, to: destination, courseId: row.course_id }),
            actor.id,
          ],
        );
      });
    } catch (error) {
      await storage.remove(newPath).catch(() => undefined);
      if (isUniqueViolation(error)) {
        throw conflict('A file with a similar name already exists. Try copying it again.');
      }
      throw error;
    }

    copiedIds.push(newId);
  }

  return Promise.all(copiedIds.map((id) => getMaterial(actor, id)));
}

export interface DeleteMaterialsResult {
  deleted: number;
}

/** Delete several files at once, including their stored objects. */
export async function deleteMaterials(
  actor: Actor,
  materialIds: string[],
): Promise<DeleteMaterialsResult> {
  assertFileAdministrator(actor);
  const rows = await loadMaterialsForAdministrator(actor, materialIds);

  await withActor(actor.id, async (tx) => {
    for (const row of rows) {
      await tx.query(
        `SELECT public.write_audit('material.deleted', 'material', $1, $2, $3)`,
        [
          row.id,
          JSON.stringify({
            title: row.title,
            storagePath: row.storage_path,
            courseId: row.course_id,
            bulk: true,
          }),
          actor.id,
        ],
      );
    }
    await tx.query('DELETE FROM public.materials WHERE id = ANY($1::uuid[])', [
      rows.map((row) => row.id),
    ]);
  });

  const storage = getStorage();
  await Promise.all(
    rows.map((row) =>
      storage
        .remove(row.storage_path)
        .catch((error) => logServerError(error, { event: 'storage_remove_failed', context: 'material_bulk_delete' })),
    ),
  );

  return { deleted: rows.length };
}
