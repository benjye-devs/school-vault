/**
 * Assignment notices.
 *
 * Administrators and the course representatives assigned to a course write
 * assignments; students read the published ones for their courses. There is
 * deliberately no submission, grading or feedback model — a student can read
 * the instructions and download the reference attachments, nothing more.
 *
 * Permissions are enforced here *and* by the row-level security policies in
 * `0006_registration_and_assignments.sql`, so a hidden button is never the only
 * thing standing between a student and a draft.
 */
import { randomUUID } from 'node:crypto';
import type {
  Actor,
  Assignment,
  AssignmentAttachment,
  AssignmentDeadline,
  AssignmentStatus,
  Paged,
} from '@/lib/types';
import { withActor } from '@/server/db/client';
import { toIso, toIsoOrNull, toNumber } from '@/server/db/values';
import { badRequest, forbidden, notFound } from '@/server/errors';
import { assertAssignmentManager, canManageAssignments } from '@/server/auth/guards';
import { buildAssignmentPath, getStorage } from '@/server/storage';
import { verifyStoredObject } from '@/server/storage/verify';
import { validateUpload, validateUploadMetadata, type ValidatedUpload } from '@/server/materials/file-policy';

/* -------------------------------------------------------------------------- */
/* Mapping                                                                      */
/* -------------------------------------------------------------------------- */

interface AssignmentRow {
  id: string;
  title: string;
  instructions: string;
  course_id: string;
  course_name: string;
  course_code: string | null;
  academic_year: string;
  semester: number;
  assigned_on: string;
  due_on: string;
  status: AssignmentStatus;
  created_by: string;
  creator_name: string | null;
  published_at: unknown;
  archived_at: unknown;
  created_at: unknown;
  updated_at: unknown;
  is_past: boolean;
  attachment_count: number | string;
}

interface AttachmentRow {
  id: string;
  assignment_id: string;
  original_filename: string;
  file_type: string;
  file_size: number | string;
  uploaded_by: string;
  uploader_name: string | null;
  created_at: unknown;
}

function mapAttachment(row: AttachmentRow): AssignmentAttachment {
  return {
    id: row.id,
    assignmentId: row.assignment_id,
    originalFilename: row.original_filename,
    fileType: row.file_type,
    fileSize: toNumber(row.file_size),
    uploadedBy: row.uploaded_by,
    uploaderName: row.uploader_name,
    createdAt: toIso(row.created_at),
  };
}

function mapAssignment(row: AssignmentRow, attachments: AssignmentAttachment[] = []): Assignment {
  return {
    id: row.id,
    title: row.title,
    instructions: row.instructions,
    courseId: row.course_id,
    courseName: row.course_name,
    courseCode: row.course_code,
    academicYear: row.academic_year,
    semester: Number(row.semester),
    assignedOn: row.assigned_on,
    dueOn: row.due_on,
    status: row.status,
    createdBy: row.created_by,
    creatorName: row.creator_name,
    publishedAt: toIsoOrNull(row.published_at),
    archivedAt: toIsoOrNull(row.archived_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    isOverdue: Boolean(row.is_past),
    attachmentCount: toNumber(row.attachment_count),
    attachments,
  };
}

const SELECT_ASSIGNMENT = `
  SELECT a.id, a.title, a.instructions, a.course_id,
         c.course_name, c.course_code, c.academic_year, c.semester,
         a.assigned_on::text AS assigned_on,
         a.due_on::text AS due_on,
         a.status, a.created_by, p.display_name AS creator_name,
         a.published_at, a.archived_at, a.created_at, a.updated_at,
         (a.due_on < current_date) AS is_past,
         (SELECT count(*)::int FROM public.assignment_attachments aa
           WHERE aa.assignment_id = a.id) AS attachment_count
    FROM public.assignments a
    JOIN public.courses c ON c.id = a.course_id
    LEFT JOIN public.profile_directory p ON p.id = a.created_by
`;

/* -------------------------------------------------------------------------- */
/* Queries                                                                      */
/* -------------------------------------------------------------------------- */

export interface AssignmentQuery {
  courseId?: string;
  status?: AssignmentStatus;
  deadline?: AssignmentDeadline;
  page?: number;
  pageSize?: number;
  /**
   * Restrict the result to courses the actor may manage. Used by the
   * management screens so a representative does not see another course's
   * published notices as if they were theirs to edit.
   */
  managedOnly?: boolean;
}

export async function listAssignments(
  actor: Actor,
  query: AssignmentQuery = {},
): Promise<Paged<Assignment>> {
  if (query.managedOnly && !canManageAssignments(actor)) {
    throw forbidden('Only administrators and course representatives can manage assignments.');
  }

  const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
  const page = Math.max(query.page ?? 1, 1);

  const params: unknown[] = [];
  const conditions: string[] = [];
  const push = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (query.courseId) conditions.push(`a.course_id = ${push(query.courseId)}`);
  if (query.status) conditions.push(`a.status = ${push(query.status)}`);
  if (query.deadline === 'upcoming') conditions.push('a.due_on >= current_date');
  if (query.deadline === 'past') conditions.push('a.due_on < current_date');

  if (query.managedOnly && actor.role === 'course_rep') {
    conditions.push(`a.course_id IN (
      SELECT cr.course_id FROM public.course_representatives cr
       WHERE cr.profile_id = ${push(actor.id)} AND cr.revoked_at IS NULL
    )`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const order =
    query.deadline === 'upcoming'
      ? 'ORDER BY a.due_on ASC, a.created_at DESC'
      : 'ORDER BY a.due_on DESC, a.created_at DESC';

  const rows = await withActor(actor.id, async (tx) => {
    const countResult = await tx.query<{ total: number | string }>(
      `SELECT count(*)::bigint AS total
         FROM public.assignments a
         JOIN public.courses c ON c.id = a.course_id
         ${where}`,
      params,
    );
    const listResult = await tx.query<AssignmentRow>(
      `${SELECT_ASSIGNMENT}
       ${where}
       ${order}
       LIMIT ${push(pageSize)} OFFSET ${push((page - 1) * pageSize)}`,
      params,
    );
    return { total: toNumber(countResult.rows[0]?.total ?? 0), rows: listResult.rows };
  });

  return {
    items: rows.rows.map((row) => mapAssignment(row)),
    total: rows.total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(rows.total / pageSize)),
  };
}

/** The next few published assignments due, for the student dashboard. */
export async function listUpcomingAssignments(actor: Actor, limit = 5): Promise<Assignment[]> {
  const result = await listAssignments(actor, {
    status: 'published',
    deadline: 'upcoming',
    pageSize: Math.min(Math.max(limit, 1), 20),
  });
  return result.items;
}

export async function getAssignment(actor: Actor, assignmentId: string): Promise<Assignment> {
  const result = await withActor(actor.id, async (tx) => {
    const assignment = await tx.query<AssignmentRow>(
      `${SELECT_ASSIGNMENT} WHERE a.id = $1`,
      [assignmentId],
    );
    if (assignment.rows.length === 0) return null;

    const attachments = await tx.query<AttachmentRow>(
      `SELECT aa.id, aa.assignment_id, aa.original_filename, aa.file_type, aa.file_size,
              aa.uploaded_by, p.display_name AS uploader_name, aa.created_at
         FROM public.assignment_attachments aa
         LEFT JOIN public.profile_directory p ON p.id = aa.uploaded_by
        WHERE aa.assignment_id = $1
        ORDER BY aa.created_at ASC`,
      [assignmentId],
    );

    return {
      row: assignment.rows[0],
      attachments: attachments.rows.map(mapAttachment),
    };
  });

  if (!result) throw notFound('That assignment is not available.');
  return mapAssignment(result.row, result.attachments);
}

/* -------------------------------------------------------------------------- */
/* Writing                                                                      */
/* -------------------------------------------------------------------------- */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function normaliseDate(value: string | null | undefined, field: string): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!DATE_PATTERN.test(trimmed)) {
    throw badRequest(`Enter the ${field} as a date.`);
  }
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
    throw badRequest(`Enter a valid ${field}.`);
  }
  return trimmed;
}

export interface AssignmentInput {
  courseId: string;
  title: string;
  instructions: string;
  assignedOn?: string | null;
  dueOn: string;
  publish?: boolean;
}

export async function createAssignment(
  actor: Actor,
  input: AssignmentInput,
): Promise<Assignment> {
  if (!canManageAssignments(actor)) {
    throw forbidden('Students cannot create assignments.');
  }
  if (!input.courseId?.trim()) throw badRequest('Choose the course this assignment belongs to.');

  await assertAssignmentManager(actor, input.courseId);

  const title = input.title?.trim() ?? '';
  if (title.length < 1 || title.length > 200) {
    throw badRequest('Give the assignment a title of up to 200 characters.');
  }

  const instructions = input.instructions?.trim() ?? '';
  if (instructions.length < 1) {
    throw badRequest('Add the instructions students need.');
  }
  if (instructions.length > 10000) {
    throw badRequest('The instructions are too long. Keep them under 10,000 characters.');
  }

  const assignedOn = normaliseDate(input.assignedOn, 'date assigned');
  const dueOn = normaliseDate(input.dueOn, 'deadline');
  if (!dueOn) throw badRequest('Choose a deadline for this assignment.');
  if (assignedOn && dueOn < assignedOn) {
    throw badRequest('The deadline cannot be before the date the assignment was set.');
  }

  const assignmentId = randomUUID();
  const status: AssignmentStatus = input.publish ? 'published' : 'draft';

  const created = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.assignments
         (id, course_id, title, instructions, assigned_on, due_on, status, created_by)
       VALUES ($1, $2, $3, $4, coalesce($5::date, current_date), $6::date, $7, $8)
       RETURNING id`,
      [assignmentId, input.courseId, title, instructions, assignedOn, dueOn, status, actor.id],
    );

    await tx.query(`SELECT public.write_audit($1, 'assignment', $2, $3, $4)`, [
      input.publish ? 'assignment.published' : 'assignment.created',
      assignmentId,
      JSON.stringify({ title, courseId: input.courseId, dueOn }),
      actor.id,
    ]);

    return result.rows[0];
  });

  return getAssignment(actor, created.id);
}

export interface AssignmentUpdate {
  title?: string;
  instructions?: string;
  assignedOn?: string | null;
  dueOn?: string;
}

export async function updateAssignment(
  actor: Actor,
  assignmentId: string,
  input: AssignmentUpdate,
): Promise<Assignment> {
  const assignment = await getAssignment(actor, assignmentId);
  await assertAssignmentManager(actor, assignment.courseId);

  if (assignment.status === 'archived') {
    throw badRequest('An archived assignment cannot be edited. Restore it first.');
  }

  const title = input.title === undefined ? assignment.title : input.title.trim();
  if (title.length < 1 || title.length > 200) {
    throw badRequest('Give the assignment a title of up to 200 characters.');
  }

  const instructions =
    input.instructions === undefined ? assignment.instructions : input.instructions.trim();
  if (instructions.length < 1) throw badRequest('Add the instructions students need.');
  if (instructions.length > 10000) {
    throw badRequest('The instructions are too long. Keep them under 10,000 characters.');
  }

  const assignedOn =
    input.assignedOn === undefined
      ? assignment.assignedOn
      : normaliseDate(input.assignedOn, 'date assigned');
  const dueOn =
    input.dueOn === undefined ? assignment.dueOn : normaliseDate(input.dueOn, 'deadline');
  if (!dueOn) throw badRequest('Choose a deadline for this assignment.');
  if (assignedOn && dueOn < assignedOn) {
    throw badRequest('The deadline cannot be before the date the assignment was set.');
  }

  await withActor(actor.id, async (tx) => {
    await tx.query(
      `UPDATE public.assignments
          SET title = $2, instructions = $3, assigned_on = $4::date, due_on = $5::date
        WHERE id = $1`,
      [assignmentId, title, instructions, assignedOn, dueOn],
    );
    await tx.query(`SELECT public.write_audit($1, 'assignment', $2, $3, $4)`, [
      'assignment.updated',
      assignmentId,
      JSON.stringify({ title, dueOn }),
      actor.id,
    ]);
  });

  return getAssignment(actor, assignmentId);
}

/** Publish, return to draft (unpublish) or archive an assignment. */
export async function setAssignmentStatus(
  actor: Actor,
  assignmentId: string,
  status: AssignmentStatus,
): Promise<Assignment> {
  const assignment = await getAssignment(actor, assignmentId);
  await assertAssignmentManager(actor, assignment.courseId);

  if (status === assignment.status) return assignment;

  if (status === 'published' && assignment.status !== 'draft') {
    throw badRequest(
      assignment.status === 'archived'
        ? 'Restore the assignment to a draft before publishing it again.'
        : 'Only a draft can be published.',
    );
  }

  await withActor(actor.id, async (tx) => {
    await tx.query(`UPDATE public.assignments SET status = $2 WHERE id = $1`, [
      assignmentId,
      status,
    ]);
    const action =
      status === 'published'
        ? 'assignment.published'
        : status === 'archived'
          ? 'assignment.archived'
          : assignment.status === 'archived'
            ? 'assignment.restored'
            : 'assignment.unpublished';
    await tx.query(`SELECT public.write_audit($1, 'assignment', $2, '{}'::jsonb, $3)`, [
      action,
      assignmentId,
      actor.id,
    ]);
  });

  return getAssignment(actor, assignmentId);
}

export async function deleteAssignment(actor: Actor, assignmentId: string): Promise<void> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can delete an assignment.');
  }

  const assignment = await getAssignment(actor, assignmentId);

  const attachments = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ storage_path: string }>(
      'SELECT storage_path FROM public.assignment_attachments WHERE assignment_id = $1',
      [assignmentId],
    );
    return result.rows;
  });

  await withActor(actor.id, async (tx) => {
    await tx.query('DELETE FROM public.assignments WHERE id = $1', [assignmentId]);
    await tx.query(`SELECT public.write_audit($1, 'assignment', $2, $3, $4)`, [
      'assignment.deleted',
      assignmentId,
      JSON.stringify({ title: assignment.title }),
      actor.id,
    ]);
  });

  const storage = getStorage();
  await Promise.all(
    attachments.map((row) => storage.remove(row.storage_path).catch(() => undefined)),
  );
}

/* -------------------------------------------------------------------------- */
/* Attachments                                                                  */
/* -------------------------------------------------------------------------- */

export interface AttachmentUpload {
  filename: string;
  declaredType: string | null;
  size: number;
  bytes: Buffer;
}

export interface DirectAttachmentFile {
  filename: string;
  declaredType: string | null;
  size: number;
}

export interface DirectAttachmentPreparation {
  direct: boolean;
  attachmentId?: string;
  signedUrl?: string;
  contentType?: string;
}

async function assertAttachmentTarget(actor: Actor, assignmentId: string): Promise<void> {
  const assignment = await getAssignment(actor, assignmentId);
  await assertAssignmentManager(actor, assignment.courseId);

  if (assignment.status === 'archived') {
    throw badRequest('An archived assignment cannot receive new attachments.');
  }
}

async function recordAttachment(
  actor: Actor,
  assignmentId: string,
  validated: ValidatedUpload,
  attachmentId: string,
  storagePath: string,
): Promise<AssignmentAttachment> {
  const row = await withActor(actor.id, async (tx) => {
    const result = await tx.query<AttachmentRow>(
      `INSERT INTO public.assignment_attachments
         (id, assignment_id, storage_path, original_filename, file_type, file_size, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, assignment_id, original_filename, file_type, file_size,
                 uploaded_by, NULL::text AS uploader_name, created_at`,
      [
        attachmentId,
        assignmentId,
        storagePath,
        validated.originalFilename,
        validated.contentType,
        validated.size,
        actor.id,
      ],
    );
    await tx.query(`SELECT public.write_audit($1, 'assignment', $2, $3, $4)`, [
      'assignment.attachment_added',
      assignmentId,
      JSON.stringify({ filename: validated.originalFilename, fileType: validated.contentType }),
      actor.id,
    ]);
    return result.rows[0];
  });

  return mapAttachment(row);
}

export async function addAttachment(
  actor: Actor,
  assignmentId: string,
  file: AttachmentUpload,
): Promise<AssignmentAttachment> {
  await assertAttachmentTarget(actor, assignmentId);

  const validated = validateUpload(file);
  const attachmentId = randomUUID();
  const storagePath = buildAssignmentPath(assignmentId, attachmentId, validated.extension);

  const storage = getStorage();
  await storage.put(storagePath, file.bytes, validated.contentType);

  try {
    return await recordAttachment(actor, assignmentId, validated, attachmentId, storagePath);
  } catch (error) {
    await storage.remove(storagePath).catch(() => undefined);
    throw error;
  }
}

/**
 * Prepare a browser-to-storage upload for an attachment that would exceed the
 * hosting provider's request-body limit.
 */
export async function prepareAttachmentDirectUpload(
  actor: Actor,
  assignmentId: string,
  file: DirectAttachmentFile,
): Promise<DirectAttachmentPreparation> {
  await assertAttachmentTarget(actor, assignmentId);

  const validated = validateUploadMetadata(file);
  const attachmentId = randomUUID();
  const storagePath = buildAssignmentPath(assignmentId, attachmentId, validated.extension);
  const signed = await getStorage().createSignedUploadUrl(storagePath);
  if (!signed) return { direct: false };

  return {
    direct: true,
    attachmentId,
    signedUrl: signed.signedUrl,
    contentType: validated.contentType,
  };
}

export interface DirectAttachmentFinaliseInput extends DirectAttachmentFile {
  attachmentId: string;
}

/** Record an attachment whose bytes were uploaded directly to private storage. */
export async function finaliseAttachmentDirectUpload(
  actor: Actor,
  assignmentId: string,
  input: DirectAttachmentFinaliseInput,
): Promise<AssignmentAttachment> {
  await assertAttachmentTarget(actor, assignmentId);

  const validated = validateUploadMetadata(input);
  const storagePath = buildAssignmentPath(assignmentId, input.attachmentId, validated.extension);
  const storage = getStorage();

  // A retry after a lost response must not delete the object belonging to the
  // attachment that was already recorded.
  const existing = await withActor(actor.id, async (tx) => {
    const result = await tx.query<AttachmentRow>(
      `SELECT id, assignment_id, original_filename, file_type, file_size,
              uploaded_by, NULL::text AS uploader_name, created_at
         FROM public.assignment_attachments
        WHERE id = $1 AND assignment_id = $2`,
      [input.attachmentId, assignmentId],
    );
    return result.rows[0] ?? null;
  });
  if (existing) {
    const stored = await storage.stat(storagePath);
    if (stored) return mapAttachment(existing);
    throw badRequest('The uploaded file could not be found in storage. Please try again.');
  }

  try {
    await verifyStoredObject(storage, storagePath, {
      size: validated.size,
      extension: validated.extension,
    });
    return await recordAttachment(actor, assignmentId, validated, input.attachmentId, storagePath);
  } catch (error) {
    await storage.remove(storagePath).catch(() => undefined);
    throw error;
  }
}

export async function removeAttachment(
  actor: Actor,
  assignmentId: string,
  attachmentId: string,
): Promise<void> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      assignment_id: string;
      course_id: string;
      storage_path: string;
      original_filename: string;
    }>(
      `SELECT aa.assignment_id, a.course_id, aa.storage_path, aa.original_filename
         FROM public.assignment_attachments aa
         JOIN public.assignments a ON a.id = aa.assignment_id
        WHERE aa.id = $1 AND aa.assignment_id = $2`,
      [attachmentId, assignmentId],
    );
    return result.rows;
  });

  const attachment = rows[0];
  if (!attachment) throw notFound('That attachment could not be found.');

  await assertAssignmentManager(actor, attachment.course_id);

  await withActor(actor.id, async (tx) => {
    await tx.query('DELETE FROM public.assignment_attachments WHERE id = $1', [attachmentId]);
    await tx.query(`SELECT public.write_audit($1, 'assignment', $2, $3, $4)`, [
      'assignment.attachment_removed',
      attachment.assignment_id,
      JSON.stringify({ filename: attachment.original_filename }),
      actor.id,
    ]);
  });

  await getStorage().remove(attachment.storage_path).catch(() => undefined);
}

export interface AssignmentFile {
  storagePath: string;
  originalFilename: string;
  fileType: string;
  assignmentTitle: string;
}

/** Authorise reading one attachment. RLS decides which parent rows exist. */
export async function authoriseAttachmentRead(
  actor: Actor,
  assignmentId: string,
  attachmentId: string,
): Promise<AssignmentFile> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      storage_path: string;
      original_filename: string;
      file_type: string;
      assignment_title: string;
    }>(
      `SELECT aa.storage_path, aa.original_filename, aa.file_type, a.title AS assignment_title
         FROM public.assignment_attachments aa
         JOIN public.assignments a ON a.id = aa.assignment_id
        WHERE aa.id = $1 AND aa.assignment_id = $2`,
      [attachmentId, assignmentId],
    );
    return result.rows;
  });

  const row = rows[0];
  if (!row) throw notFound('That attachment is not available.');

  return {
    storagePath: row.storage_path,
    originalFilename: row.original_filename,
    fileType: row.file_type,
    assignmentTitle: row.assignment_title,
  };
}
