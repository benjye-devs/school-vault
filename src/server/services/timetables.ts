/**
 * Timetable service.
 *
 * A timetable is a published document. Administrators publish a new one
 * directly; course representatives submit a pending proposal that only an
 * administrator can approve. Publishing or approving always supersedes the
 * previous active timetable, so the replacement history is preserved.
 *
 * As with materials, the service enforces the workflow and the database's
 * row-level security policies are the backstop.
 */
import { randomUUID } from 'node:crypto';
import type { Actor, PublishedTimetableEntry, Role, Timetable, TimetableStatus } from '@/lib/types';
import { aiConfigured } from '@/server/ai/provider';
import {
  extractTimetableEntriesFromBuffer,
  validateEntryInput,
} from '@/server/services/student-timetables';
import { withActor } from '@/server/db/client';
import { logServerError } from '@/server/logging';
import { toIso, toIsoOrNull, toNumber } from '@/server/db/values';
import { badRequest, conflict, forbidden, notFound } from '@/server/errors';
import { buildTimetablePath, getStorage } from '@/server/storage';
import { verifyStoredObject } from '@/server/storage/verify';
import type { ValidatedUpload } from '@/server/materials/file-policy';
import {
  validateTimetableUpload,
  validateTimetableUploadMetadata,
} from '@/server/timetables/file-policy';

/* -------------------------------------------------------------------------- */
/* Mapping                                                                      */
/* -------------------------------------------------------------------------- */

interface TimetableRow {
  id: string;
  title: string;
  description: string | null;
  academic_year: string;
  semester: number;
  storage_path: string;
  original_filename: string;
  file_type: string;
  file_size: number | string;
  uploaded_by: string;
  uploader_name: string | null;
  uploader_role: Role | null;
  status: TimetableStatus;
  replaces_id: string | null;
  moderation_feedback: string | null;
  approved_by: string | null;
  approved_at: unknown;
  published_at: unknown;
  created_at: unknown;
  updated_at: unknown;
}

function mapTimetable(row: TimetableRow): Timetable {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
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
    replacesId: row.replaces_id,
    moderationFeedback: row.moderation_feedback,
    approvedBy: row.approved_by,
    approvedAt: toIsoOrNull(row.approved_at),
    publishedAt: toIsoOrNull(row.published_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

const SELECT_TIMETABLE = `
  SELECT t.id, t.title, t.description, t.academic_year, t.semester,
         t.storage_path, t.original_filename, t.file_type, t.file_size,
         t.uploaded_by, t.status, t.replaces_id, t.moderation_feedback,
         t.approved_by, t.approved_at, t.published_at, t.created_at, t.updated_at,
         d.display_name AS uploader_name, d.role AS uploader_role
    FROM public.timetables t
    LEFT JOIN public.profile_directory d ON d.id = t.uploaded_by
`;

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === '23505'
  );
}

/* -------------------------------------------------------------------------- */
/* Queries                                                                      */
/* -------------------------------------------------------------------------- */

export interface TimetableBoard {
  /** The single official timetable, if one has been published. */
  active: Timetable | null;
  /** Pending proposals waiting for an administrator. */
  awaitingReview: Timetable[];
  /** The signed-in representative's own proposals and their outcomes. */
  myProposals: Timetable[];
  /** Earlier published versions, newest first. */
  history: Timetable[];
}

export async function listTimetables(actor: Actor): Promise<TimetableBoard> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<TimetableRow>(
      `${SELECT_TIMETABLE}
       ORDER BY
         CASE t.status
           WHEN 'active' THEN 0
           WHEN 'pending' THEN 1
           WHEN 'rejected' THEN 2
           ELSE 3
         END,
         t.published_at DESC NULLS LAST,
         t.created_at DESC`,
    );
    return result.rows;
  });

  const timetables = rows.map(mapTimetable);
  const active = timetables.find((timetable) => timetable.status === 'active') ?? null;
  const awaitingReview =
    actor.role === 'admin'
      ? timetables.filter((timetable) => timetable.status === 'pending')
      : [];
  const myProposals =
    actor.role === 'admin'
      ? []
      : timetables.filter(
          (timetable) =>
            timetable.uploadedBy === actor.id &&
            (timetable.status === 'pending' || timetable.status === 'rejected'),
        );
  const history = timetables
    .filter((timetable) => timetable.status === 'superseded')
    .sort((a, b) => {
      const left = a.publishedAt ?? a.createdAt;
      const right = b.publishedAt ?? b.createdAt;
      return right.localeCompare(left);
    });

  return { active, awaitingReview, myProposals, history };
}

export async function getTimetable(actor: Actor, timetableId: string): Promise<Timetable> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<TimetableRow>(`${SELECT_TIMETABLE} WHERE t.id = $1`, [
      timetableId,
    ]);
    return result.rows;
  });

  const row = rows[0];
  if (!row) throw notFound('That timetable is not available.');
  return mapTimetable(row);
}

/* -------------------------------------------------------------------------- */
/* Structured entries extracted from the published document                   */
/* -------------------------------------------------------------------------- */

interface ActiveTimetableRow {
  id: string;
  storage_path: string;
  original_filename: string;
  entries_extracted_at: unknown;
}

interface PublishedEntryRow {
  id: string;
  timetable_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  course_code: string | null;
  course_title: string;
  venue: string | null;
  lecturer: string | null;
  uncertain: boolean;
  source: string | null;
}

function mapPublishedEntry(row: PublishedEntryRow): PublishedTimetableEntry {
  return {
    id: row.id,
    timetableId: row.timetable_id,
    dayOfWeek: Number(row.day_of_week),
    startTime: String(row.start_time).slice(0, 5),
    endTime: String(row.end_time).slice(0, 5),
    courseCode: row.course_code,
    courseTitle: row.course_title,
    venue: row.venue,
    lecturer: row.lecturer,
    uncertain: Boolean(row.uncertain),
    source: row.source === 'manual' ? 'manual' : 'extracted',
  };
}

/**
 * Structured classes for the school's active published timetable.
 *
 * Classes typed in by the rep/admin (`source = 'manual'`, possibly with
 * no timetable document at all) are shown for everyone and always win
 * over auto-extracted copies. Otherwise classes are extracted once from
 * the uploaded document (by the first viewer who needs them, when
 * `extractIfMissing` is set) and cached — students never upload anything
 * themselves. `entries_extracted_at` on the timetable row marks
 * a completed attempt (even with zero classes found) so empty results
 * are not re-extracted on every view; publishing a replacement re-arms
 * extraction. Any failure (including the 0034 migration not yet applied)
 * degrades to an empty list — callers fall back to the document itself.
 */
export async function getActivePublishedTimetableEntries(
  actor: Actor,
  options: { extractIfMissing?: boolean } = {},
): Promise<PublishedTimetableEntry[]> {
  let active: ActiveTimetableRow | null;
  try {
    active = await withActor(actor.id, async (tx) => {
      const result = await tx.query<ActiveTimetableRow>(
        `SELECT id, storage_path, original_filename, entries_extracted_at
           FROM public.timetables
          WHERE status = 'active' AND school_id = $1
          ORDER BY published_at DESC NULLS LAST, created_at DESC
          LIMIT 1`,
        [actor.schoolId],
      );
      return result.rows[0] ?? null;
    });
  } catch {
    return [];
  }

  const activeRow = active;
  const readEntries = async (): Promise<PublishedTimetableEntry[]> => {
    const rows = await withActor(actor.id, async (tx) => {
      const result = await tx.query<PublishedEntryRow>(
        `SELECT id, timetable_id, day_of_week, start_time, end_time, course_code,
                course_title, venue, lecturer, uncertain, source
           FROM public.published_timetable_entries
          WHERE school_id = $1
            AND (timetable_id = $2 OR (source = 'manual' AND timetable_id IS NULL))
          ORDER BY day_of_week, start_time`,
        [actor.schoolId, activeRow?.id ?? null],
      );
      return result.rows;
    });
    // A manually entered class wins over an auto-extracted copy of the
    // same class (same day, times and title).
    const byKey = new Map<string, PublishedTimetableEntry>();
    for (const row of rows) {
      const entry = mapPublishedEntry(row);
      const key = `${entry.dayOfWeek}|${entry.startTime}|${entry.endTime}|${entry.courseTitle.trim().toLowerCase()}`;
      const existing = byKey.get(key);
      if (!existing || entry.source === 'manual') byKey.set(key, entry);
    }
    return [...byKey.values()].sort(
      (a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime),
    );
  };

  let cached: PublishedTimetableEntry[];
  try {
    cached = await readEntries();
  } catch {
    return [];
  }
  if (
    cached.length > 0 ||
    !activeRow ||
    activeRow.entries_extracted_at ||
    !options.extractIfMissing
  ) {
    return cached;
  }

  try {
    if (!aiConfigured()) return cached;
    const extension = activeRow.original_filename.split('.').pop()?.toLowerCase() ?? '';
    const buffer = await getStorage().get(activeRow.storage_path);
    const { entries } = await extractTimetableEntriesFromBuffer(actor, extension, buffer);

    await withActor(actor.id, async (tx) => {
      // Only auto-read classes are replaced — typed-in classes survive.
      await tx.query(
        "DELETE FROM public.published_timetable_entries WHERE timetable_id = $1 AND source = 'extracted'",
        [activeRow.id],
      );
      for (const entry of entries) {
        await tx.query(
          `INSERT INTO public.published_timetable_entries
             (timetable_id, school_id, day_of_week, start_time, end_time, course_code,
              course_title, venue, lecturer, uncertain, source, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'extracted', $11)
           ON CONFLICT (timetable_id, day_of_week, start_time, end_time, course_title)
           DO NOTHING`,
          [
            activeRow.id,
            actor.schoolId,
            entry.dayOfWeek,
            entry.startTime,
            entry.endTime,
            entry.courseCode,
            entry.courseTitle,
            entry.venue,
            entry.lecturer,
            entry.uncertain,
            actor.id,
          ],
        );
      }
      await tx.query('UPDATE public.timetables SET entries_extracted_at = now() WHERE id = $1', [
        activeRow.id,
      ]);
    });
    return await readEntries();
  } catch (error) {
    logServerError(error, {
      event: 'published_timetable_extract_failed',
      timetableId: activeRow.id,
    });
    return cached;
  }
}

/* -------------------------------------------------------------------------- */
/* Classes typed in by the class representative / administrator               */
/* -------------------------------------------------------------------------- */

export interface PublishedEntryInput {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  courseTitle: string;
  courseCode?: string | null;
  venue?: string | null;
  lecturer?: string | null;
}

const RETURNING_PUBLISHED_ENTRY =
  'RETURNING id, timetable_id, day_of_week, start_time, end_time, course_code, course_title, venue, lecturer, uncertain, source';

function assertCanManagePublishedEntries(actor: Actor): void {
  if (actor.role === 'student') {
    throw forbidden(
      'Only a class representative or an administrator can enter the official timetable.',
    );
  }
}

type DbTx = Parameters<Parameters<typeof withActor>[1]>[0];

async function activeTimetableId(tx: DbTx, schoolId: string): Promise<string | null> {
  const result = await tx.query<{ id: string }>(
    `SELECT id FROM public.timetables
      WHERE status = 'active' AND school_id = $1
      ORDER BY published_at DESC NULLS LAST, created_at DESC
      LIMIT 1`,
    [schoolId],
  );
  return result.rows[0]?.id ?? null;
}

function duplicateClassError(): Error {
  return conflict(
    'A class with this day, time and title already exists. Edit or delete it instead.',
  );
}

/**
 * Add (or replace) a class typed in by the rep/admin. The class is stored
 * shared for the whole school, so it appears in every member's week view
 * and dashboard "next class" immediately — no upload or AI extraction
 * needed. When no timetable document is published yet the class belongs
 * to the school itself and still shows for everyone.
 */
export async function addPublishedTimetableEntry(
  actor: Actor,
  input: PublishedEntryInput,
): Promise<PublishedTimetableEntry> {
  assertCanManagePublishedEntries(actor);
  const entry = validateEntryInput({ ...input, uncertain: false });

  try {
    return await withActor(actor.id, async (tx) => {
      const timetableId = await activeTimetableId(tx, actor.schoolId);

      const existing = await tx.query<{ id: string }>(
        `SELECT id FROM public.published_timetable_entries
          WHERE school_id = $1
            AND (timetable_id IS NULL OR timetable_id = $2)
            AND day_of_week = $3 AND start_time = $4 AND end_time = $5
            AND lower(course_title) = lower($6)
          ORDER BY (timetable_id IS NOT NULL) DESC
          LIMIT 1`,
        [
          actor.schoolId,
          timetableId,
          entry.dayOfWeek,
          entry.startTime,
          entry.endTime,
          entry.courseTitle,
        ],
      );

      let row: PublishedEntryRow;
      if (existing.rows[0]) {
        const result = await tx.query<PublishedEntryRow>(
          `UPDATE public.published_timetable_entries
              SET timetable_id = COALESCE($3, timetable_id),
                  day_of_week = $4, start_time = $5, end_time = $6,
                  course_code = $7, course_title = $8, venue = $9, lecturer = $10,
                  uncertain = false, source = 'manual', created_by = $11, updated_at = now()
            WHERE id = $1 AND school_id = $2
            ${RETURNING_PUBLISHED_ENTRY}`,
          [
            existing.rows[0].id,
            actor.schoolId,
            timetableId,
            entry.dayOfWeek,
            entry.startTime,
            entry.endTime,
            entry.courseCode,
            entry.courseTitle,
            entry.venue,
            entry.lecturer,
            actor.id,
          ],
        );
        row = result.rows[0];
      } else {
        const result = await tx.query<PublishedEntryRow>(
          `INSERT INTO public.published_timetable_entries
             (timetable_id, school_id, day_of_week, start_time, end_time, course_code,
              course_title, venue, lecturer, uncertain, source, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false,'manual',$10)
           ${RETURNING_PUBLISHED_ENTRY}`,
          [
            timetableId,
            actor.schoolId,
            entry.dayOfWeek,
            entry.startTime,
            entry.endTime,
            entry.courseCode,
            entry.courseTitle,
            entry.venue,
            entry.lecturer,
            actor.id,
          ],
        );
        row = result.rows[0];
      }

      if (timetableId) {
        // Stop automatic extraction from trying to overwrite typed classes.
        await tx.query('UPDATE public.timetables SET entries_extracted_at = now() WHERE id = $1', [
          timetableId,
        ]);
      }

      await tx.query(`SELECT public.write_audit($1, 'timetable_entry', $2, $3, $4)`, [
        'timetable.entry_added',
        row.id,
        JSON.stringify({
          dayOfWeek: entry.dayOfWeek,
          startTime: entry.startTime,
          endTime: entry.endTime,
          courseTitle: entry.courseTitle,
          source: 'manual',
        }),
        actor.id,
      ]);

      return mapPublishedEntry(row);
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateClassError();
    throw error;
  }
}

export async function updatePublishedTimetableEntry(
  actor: Actor,
  entryId: string,
  input: Partial<PublishedEntryInput>,
): Promise<PublishedTimetableEntry> {
  assertCanManagePublishedEntries(actor);

  try {
    return await withActor(actor.id, async (tx) => {
      const existing = await tx.query<PublishedEntryRow>(
        `SELECT id, timetable_id, day_of_week, start_time, end_time, course_code,
                course_title, venue, lecturer, uncertain, source
           FROM public.published_timetable_entries
          WHERE id = $1 AND school_id = $2`,
        [entryId, actor.schoolId],
      );
      const current = existing.rows[0];
      if (!current) throw notFound('That class could not be found.');

      const merged = validateEntryInput({
        dayOfWeek: input.dayOfWeek ?? Number(current.day_of_week),
        startTime: input.startTime ?? String(current.start_time).slice(0, 5),
        endTime: input.endTime ?? String(current.end_time).slice(0, 5),
        courseTitle: input.courseTitle ?? current.course_title,
        courseCode: input.courseCode ?? current.course_code,
        venue: input.venue ?? current.venue,
        lecturer: input.lecturer ?? current.lecturer,
        uncertain: false,
      });

      const result = await tx.query<PublishedEntryRow>(
        `UPDATE public.published_timetable_entries
            SET day_of_week = $3, start_time = $4, end_time = $5, course_code = $6,
                course_title = $7, venue = $8, lecturer = $9, uncertain = false,
                source = 'manual', created_by = $10, updated_at = now()
          WHERE id = $1 AND school_id = $2
          ${RETURNING_PUBLISHED_ENTRY}`,
        [
          entryId,
          actor.schoolId,
          merged.dayOfWeek,
          merged.startTime,
          merged.endTime,
          merged.courseCode,
          merged.courseTitle,
          merged.venue,
          merged.lecturer,
          actor.id,
        ],
      );
      const row = result.rows[0];

      await tx.query(`SELECT public.write_audit($1, 'timetable_entry', $2, $3, $4)`, [
        'timetable.entry_updated',
        row.id,
        JSON.stringify({ courseTitle: merged.courseTitle, source: 'manual' }),
        actor.id,
      ]);

      return mapPublishedEntry(row);
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateClassError();
    throw error;
  }
}

export async function deletePublishedTimetableEntry(
  actor: Actor,
  entryId: string,
): Promise<void> {
  assertCanManagePublishedEntries(actor);

  await withActor(actor.id, async (tx) => {
    const result = await tx.query(
      'DELETE FROM public.published_timetable_entries WHERE id = $1 AND school_id = $2',
      [entryId, actor.schoolId],
    );
    if (result.rowCount === 0) throw notFound('That class could not be found.');

    await tx.query(`SELECT public.write_audit($1, 'timetable_entry', $2, $3, $4)`, [
      'timetable.entry_deleted',
      entryId,
      JSON.stringify({ source: 'manual-entry' }),
      actor.id,
    ]);
  });
}

/* -------------------------------------------------------------------------- */
/* Upload                                                                       */
/* -------------------------------------------------------------------------- */

export interface UploadTimetableInput {
  academicYear: string;
  semester: number;
  title: string;
  description?: string | null;
  file: {
    filename: string;
    declaredType: string | null;
    size: number;
    bytes: Buffer;
  };
}

export interface DirectTimetableFile {
  filename: string;
  declaredType: string | null;
  size: number;
}

export interface DirectTimetablePreparation {
  direct: boolean;
  timetableId?: string;
  signedUrl?: string;
  contentType?: string;
}

interface NormalisedTimetableDetails {
  academicYear: string;
  semester: number;
  title: string;
  description: string | null;
}

function normaliseTimetableDetails(input: {
  academicYear: string;
  semester: number;
  title: string;
  description?: string | null;
}): NormalisedTimetableDetails {
  const academicYear = input.academicYear.trim();
  const title = input.title.trim();
  if (!academicYear) throw badRequest('Please choose an academic year.');
  if (academicYear.length > 20) throw badRequest('That academic year is too long.');
  if (!Number.isInteger(input.semester) || input.semester < 1 || input.semester > 3) {
    throw badRequest('Please choose a semester.');
  }
  if (!title) throw badRequest('Please give the timetable a title.');
  if (title.length > 300) throw badRequest('The title must be 300 characters or fewer.');
  const description = input.description?.trim() || null;
  if (description && description.length > 5000) {
    throw badRequest('The description must be 5,000 characters or fewer.');
  }
  return { academicYear, semester: input.semester, title, description };
}

/**
 * Insert the timetable row and make it the active one when an administrator
 * publishes it. Kept separate from the storage write so callers can remove an
 * uploaded object when the insert is rejected.
 */
async function recordTimetable(
  actor: Actor,
  details: NormalisedTimetableDetails,
  validated: ValidatedUpload,
  timetableId: string,
  storagePath: string,
): Promise<void> {
  const publishesImmediately = actor.role === 'admin';
  const now = new Date().toISOString();

  try {
    await withActor(actor.id, async (tx) => {
      const current = await tx.query<{ id: string }>(
        `SELECT id FROM public.timetables WHERE status = 'active' FOR UPDATE`,
      );
      const replacedId = current.rows[0]?.id ?? null;

      if (publishesImmediately && replacedId) {
        // Free the single-active slot before inserting the new official copy.
        await tx.query(
          `UPDATE public.timetables
              SET status = 'superseded', updated_at = now()
            WHERE id = $1`,
          [replacedId],
        );
      }

      await tx.query(
        `INSERT INTO public.timetables
           (id, title, description, academic_year, semester, storage_path,
            original_filename, file_type, file_size, uploaded_by, status, replaces_id,
            approved_by, approved_at, published_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          timetableId,
          details.title,
          details.description,
          details.academicYear,
          details.semester,
          storagePath,
          validated.originalFilename,
          validated.contentType,
          validated.size,
          actor.id,
          publishesImmediately ? 'active' : 'pending',
          replacedId,
          publishesImmediately ? actor.id : null,
          publishesImmediately ? now : null,
          publishesImmediately ? now : null,
        ],
      );

      await tx.query(
        `SELECT public.write_audit($1, 'timetable', $2, $3, $4)`,
        [
          publishesImmediately ? 'timetable.published' : 'timetable.proposed',
          timetableId,
          JSON.stringify({
            title: details.title,
            academicYear: details.academicYear,
            semester: details.semester,
            fileType: validated.contentType,
            fileSize: validated.size,
            replaces: replacedId,
          }),
          actor.id,
        ],
      );
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict('Another timetable was published at the same time. Please try again.');
    }
    throw error;
  }
}

export async function uploadTimetable(
  actor: Actor,
  input: UploadTimetableInput,
): Promise<Timetable> {
  if (actor.role === 'student') {
    throw forbidden(
      'Students cannot upload timetables. Ask a course representative or an administrator to publish it.',
    );
  }

  const details = normaliseTimetableDetails(input);
  const validated = validateTimetableUpload(input.file);

  const timetableId = randomUUID();
  const storagePath = buildTimetablePath(timetableId, validated.extension);

  const storage = getStorage();
  await storage.put(storagePath, input.file.bytes, validated.contentType);

  try {
    await recordTimetable(actor, details, validated, timetableId, storagePath);
  } catch (error) {
    await storage.remove(storagePath).catch(() => undefined);
    throw error;
  }

  return getTimetable(actor, timetableId);
}

/**
 * Prepare a browser-to-storage upload for a timetable that would exceed the
 * hosting provider's request-body limit.
 */
export async function prepareTimetableDirectUpload(
  actor: Actor,
  input: DirectTimetableFile,
): Promise<DirectTimetablePreparation> {
  if (actor.role === 'student') {
    throw forbidden(
      'Students cannot upload timetables. Ask a course representative or an administrator to publish it.',
    );
  }

  const validated = validateTimetableUploadMetadata(input);
  const timetableId = randomUUID();
  const storagePath = buildTimetablePath(timetableId, validated.extension);
  const signed = await getStorage().createSignedUploadUrl(storagePath);
  if (!signed) return { direct: false };

  return {
    direct: true,
    timetableId,
    signedUrl: signed.signedUrl,
    contentType: validated.contentType,
  };
}

export interface DirectTimetableFinaliseInput
  extends Omit<UploadTimetableInput, 'file'>,
    DirectTimetableFile {
  timetableId: string;
}

/** Record a timetable whose bytes were uploaded directly to private storage. */
export async function finaliseTimetableDirectUpload(
  actor: Actor,
  input: DirectTimetableFinaliseInput,
): Promise<Timetable> {
  if (actor.role === 'student') {
    throw forbidden(
      'Students cannot upload timetables. Ask a course representative or an administrator to publish it.',
    );
  }

  const details = normaliseTimetableDetails(input);
  const validated = validateTimetableUploadMetadata(input);
  const storagePath = buildTimetablePath(input.timetableId, validated.extension);
  const storage = getStorage();

  // A retry after a lost response must not delete the object belonging to the
  // timetable that was already recorded.
  const existing = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ storage_path: string }>(
      'SELECT storage_path FROM public.timetables WHERE id = $1',
      [input.timetableId],
    );
    return result.rows[0] ?? null;
  });
  if (existing) {
    if (existing.storage_path === storagePath) {
      return getTimetable(actor, input.timetableId);
    }
    await storage.remove(storagePath).catch(() => undefined);
    throw conflict('That upload has already been recorded.');
  }

  try {
    await verifyStoredObject(storage, storagePath, {
      size: validated.size,
      extension: validated.extension,
    });
    await recordTimetable(actor, details, validated, input.timetableId, storagePath);
  } catch (error) {
    await storage.remove(storagePath).catch(() => undefined);
    throw error;
  }

  return getTimetable(actor, input.timetableId);
}

/* -------------------------------------------------------------------------- */
/* Moderation                                                                   */
/* -------------------------------------------------------------------------- */

export async function approveTimetable(actor: Actor, timetableId: string): Promise<Timetable> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can approve a timetable proposal.');
  }

  await withActor(actor.id, async (tx) => {
    const target = await tx.query<{
      id: string;
      title: string;
      status: TimetableStatus;
      replaces_id: string | null;
    }>(
      `SELECT id, title, status, replaces_id
         FROM public.timetables
        WHERE id = $1
        FOR UPDATE`,
      [timetableId],
    );

    const timetable = target.rows[0];
    if (!timetable) throw notFound('That timetable is not available.');
    if (timetable.status !== 'pending') {
      throw conflict('Only a timetable awaiting review can be approved.');
    }

    const current = await tx.query<{ id: string }>(
      `SELECT id FROM public.timetables
        WHERE status = 'active' AND id <> $1
        FOR UPDATE`,
      [timetableId],
    );
    const replacedId = current.rows[0]?.id ?? timetable.replaces_id;

    if (current.rows[0]) {
      await tx.query(
        `UPDATE public.timetables
            SET status = 'superseded', updated_at = now()
          WHERE id = $1`,
        [current.rows[0].id],
      );
    }

    await tx.query(
      `UPDATE public.timetables
          SET status = 'active', replaces_id = $2,
              approved_by = $3, approved_at = now(), published_at = now(),
              moderation_feedback = NULL, updated_at = now()
        WHERE id = $1`,
      [timetableId, replacedId, actor.id],
    );

    await tx.query(
      `SELECT public.write_audit('timetable.approved', 'timetable', $1, $2, $3)`,
      [
        timetableId,
        JSON.stringify({ title: timetable.title, replaces: replacedId }),
        actor.id,
      ],
    );
  });

  return getTimetable(actor, timetableId);
}

export async function rejectTimetable(
  actor: Actor,
  timetableId: string,
  feedback: string,
): Promise<Timetable> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can reject a timetable proposal.');
  }

  const reason = feedback.trim();
  if (!reason) {
    throw badRequest('Please give a reason so the uploader knows what to change.');
  }
  if (reason.length > 1000) {
    throw badRequest('The reason must be 1,000 characters or fewer.');
  }

  await withActor(actor.id, async (tx) => {
    const target = await tx.query<{ id: string; title: string; status: TimetableStatus }>(
      `SELECT id, title, status FROM public.timetables WHERE id = $1 FOR UPDATE`,
      [timetableId],
    );
    const timetable = target.rows[0];
    if (!timetable) throw notFound('That timetable is not available.');
    if (timetable.status !== 'pending') {
      throw conflict('Only a timetable awaiting review can be rejected.');
    }

    await tx.query(
      `UPDATE public.timetables
          SET status = 'rejected', moderation_feedback = $2,
              approved_by = NULL, approved_at = NULL, updated_at = now()
        WHERE id = $1`,
      [timetableId, reason],
    );

    await tx.query(
      `SELECT public.write_audit('timetable.rejected', 'timetable', $1, $2, $3)`,
      [timetableId, JSON.stringify({ title: timetable.title, feedback: reason }), actor.id],
    );
  });

  return getTimetable(actor, timetableId);
}

export async function deleteTimetable(actor: Actor, timetableId: string): Promise<void> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can delete a timetable.');
  }

  const timetable = await getTimetable(actor, timetableId);

  await withActor(actor.id, async (tx) => {
    await tx.query(
      `SELECT public.write_audit('timetable.deleted', 'timetable', $1, $2, $3)`,
      [
        timetableId,
        JSON.stringify({
          title: timetable.title,
          status: timetable.status,
          storagePath: timetable.storagePath,
        }),
        actor.id,
      ],
    );
    await tx.query('DELETE FROM public.timetables WHERE id = $1', [timetableId]);
  });

  await getStorage()
    .remove(timetable.storagePath)
    .catch((error) => logServerError(error, { event: 'storage_remove_failed', context: 'timetable_delete' }));
}
