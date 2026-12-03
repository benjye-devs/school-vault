/**
 * Administration service.
 *
 * Everything in here requires the `admin` role, which is derived from the
 * database — never from the request.
 */
import type {
  Actor,
  ApprovedStudent,
  AuditEntry,
  CourseRepresentative,
  Paged,
  ProfileSummary,
  RegistrationStatus,
  RegistrationSummary,
  Role,
} from '@/lib/types';
import { withActor } from '@/server/db/client';
import { destroyAllSessions } from '@/server/auth/session';
import { toIso, toIsoOrNull, toNumber } from '@/server/db/values';
import { badRequest, conflict, forbidden, notFound } from '@/server/errors';
import { isValidIndexNumber } from '@/server/services/auth';
import { enrollStudentInTransaction } from '@/server/services/course-enrollments';
import { normaliseIndexNumber } from '@/server/auth/password';

/* -------------------------------------------------------------------------- */
/* Approved index numbers                                                      */
/* -------------------------------------------------------------------------- */

interface ApprovedStudentRow {
  id: string;
  index_number: string;
  full_name: string | null;
  approved: boolean;
  claimed_at: unknown;
  created_at: unknown;
  registered_profile_id: string | null;
  registered_name: string | null;
}

export async function listApprovedStudents(actor: Actor): Promise<ApprovedStudent[]> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can manage index numbers.');

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<ApprovedStudentRow>(
      `SELECT a.id, a.index_number, a.full_name, a.approved, a.claimed_at, a.created_at,
              p.id AS registered_profile_id, p.display_name AS registered_name
         FROM public.approved_students a
         LEFT JOIN public.profiles p ON p.approved_student_id = a.id
        ORDER BY a.index_number ASC`,
    );
    return result.rows;
  });

  return rows.map(mapApprovedStudent);
}

function mapApprovedStudent(row: ApprovedStudentRow): ApprovedStudent {
  return {
    id: row.id,
    indexNumber: row.index_number,
    fullName: row.full_name,
    approved: row.approved,
    claimedAt: toIsoOrNull(row.claimed_at),
    createdAt: toIso(row.created_at),
    registeredProfileId: row.registered_profile_id,
    registeredName: row.registered_name,
  };
}

export async function addApprovedStudent(
  actor: Actor,
  indexNumber: string,
  fullName?: string | null,
): Promise<ApprovedStudent> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can approve index numbers.');

  const normalised = normaliseIndexNumber(indexNumber ?? '');
  if (!isValidIndexNumber(normalised)) {
    throw badRequest('That index number is not in a valid format.');
  }

  try {
    const row = await withActor(actor.id, async (tx) => {
      const result = await tx.query<ApprovedStudentRow>(
        `INSERT INTO public.approved_students (index_number, full_name, approved, approved_by)
         VALUES ($1, $2, true, $3)
         RETURNING id, index_number, full_name, approved, claimed_at, created_at,
                   NULL::uuid AS registered_profile_id, NULL::text AS registered_name`,
        [normalised, fullName?.trim() || null, actor.id],
      );
      await tx.query(
        `SELECT public.write_audit('approved_student.added', 'approved_student', $1, $2, $3)`,
        [result.rows[0].id, JSON.stringify({ indexNumber: normalised }), actor.id],
      );
      return result.rows[0];
    });

    return mapApprovedStudent(row);
  } catch (error) {
    // Unique violation: the number is already on the list. Tell the
    // administrator instead of returning a generic server error.
    if ((error as { code?: string } | null)?.code === '23505') {
      throw conflict('That index number is already on the approved list.');
    }
    throw error;
  }
}

export async function setApprovedStudentApproval(
  actor: Actor,
  approvedStudentId: string,
  approved: boolean,
): Promise<void> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can approve index numbers.');

  await withActor(actor.id, async (tx) => {
    const result = await tx.query(
      `UPDATE public.approved_students
          SET approved = $2, approved_by = $3
        WHERE id = $1`,
      [approvedStudentId, approved, actor.id],
    );
    if (result.rowCount === 0) {
      throw notFound('That index number could not be found.');
    }
    await tx.query(
      `SELECT public.write_audit('approved_student.approval_changed', 'approved_student', $1, $2, $3)`,
      [approvedStudentId, JSON.stringify({ approved }), actor.id],
    );
  });
}

/**
 * Remove an index number from the approved list.
 *
 * Deleting an approved index releases any linked account (profiles.approved_student_id
 * is set to NULL on delete). The deletion is audited so there is still a record of
 * which index numbers were removed and by whom.
 */
export async function deleteApprovedStudent(
  actor: Actor,
  approvedStudentId: string,
): Promise<void> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can delete index numbers.');

  await withActor(actor.id, async (tx) => {
    const found = await tx.query<{
      index_number: string;
      full_name: string | null;
      approved: boolean;
      registered_profile_id: string | null;
    }>(
      `SELECT a.index_number, a.full_name, a.approved, p.id AS registered_profile_id
         FROM public.approved_students a
         LEFT JOIN public.profiles p ON p.approved_student_id = a.id
        WHERE a.id = $1`,
      [approvedStudentId],
    );
    const student = found.rows[0];
    if (!student) throw notFound('That index number could not be found.');

    const deleted = await tx.query(
      'DELETE FROM public.approved_students WHERE id = $1',
      [approvedStudentId],
    );
    if (deleted.rowCount === 0) {
      throw notFound('That index number could not be found.');
    }

    await tx.query(
      `SELECT public.write_audit('approved_student.deleted', 'approved_student', NULL, $1, $2)`,
      [
        JSON.stringify({
          indexNumber: student.index_number,
          fullName: student.full_name,
          approved: student.approved,
          hadRegisteredProfile: Boolean(student.registered_profile_id),
        }),
        actor.id,
      ],
    );
  });
}

export interface ImportResult {
  total: number;
  added: number;
  skipped: number;
  failed: number;
  entries: Array<{ line: number; indexNumber: string; status: string; message?: string }>;
}

/** Import a list of index numbers from CSV-ish text. */
export async function importApprovedStudents(
  actor: Actor,
  content: string,
): Promise<ImportResult> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can import index numbers.');

  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const result: ImportResult = { total: lines.length, added: 0, skipped: 0, failed: 0, entries: [] };
  const pending: Array<{ line: number; indexNumber: string; fullName: string | null }> = [];

  for (const [index, line] of lines.entries()) {
    const lineNumber = index + 1;
    const [rawNumber, ...rest] = line.split(',');
    const normalised = normaliseIndexNumber(rawNumber ?? '');

    // A header row is common in exported spreadsheets. Recognise it before
    // validating, because header text is never a valid index number.
    if (/^INDEX[\s_-]?(NUMBER|NO)?$/i.test(normalised.replace(/[\s_-]/g, '_'))) {
      result.skipped += 1;
      result.entries.push({ line: lineNumber, indexNumber: normalised, status: 'header' });
      continue;
    }

    if (!normalised || !isValidIndexNumber(normalised)) {
      result.failed += 1;
      result.entries.push({
        line: lineNumber,
        indexNumber: rawNumber ?? '',
        status: 'invalid',
        message: 'Not a valid index number.',
      });
      continue;
    }

    pending.push({
      line: lineNumber,
      indexNumber: normalised,
      fullName: rest.join(',').trim() || null,
    });
  }

  // Insert the whole batch in a single statement. Handling each line in its own
  // transaction (and re-reading the whole list after every insert) made large
  // imports take minutes; this is a handful of round trips regardless of size.
  if (pending.length > 0) {
    await withActor(actor.id, async (tx) => {
      const inserted = await tx.query<{ index_number: string }>(
        `INSERT INTO public.approved_students (index_number, full_name, approved, approved_by)
         SELECT input.index_number, input.full_name, true, $2
           FROM jsonb_to_recordset($1::jsonb)
                AS input(index_number text, full_name text)
          ON CONFLICT (index_number) DO NOTHING
         RETURNING index_number`,
        [
          JSON.stringify(
            pending.map((entry) => ({
              index_number: entry.indexNumber,
              full_name: entry.fullName,
            })),
          ),
          actor.id,
        ],
      );

      const insertedNumbers = new Set(inserted.rows.map((row) => row.index_number));
      const claimed = new Set<string>();

      for (const entry of pending) {
        if (insertedNumbers.has(entry.indexNumber) && !claimed.has(entry.indexNumber)) {
          claimed.add(entry.indexNumber);
          result.entries.push({
            line: entry.line,
            indexNumber: entry.indexNumber,
            status: 'added',
          });
        } else {
          result.skipped += 1;
          result.entries.push({
            line: entry.line,
            indexNumber: entry.indexNumber,
            status: 'duplicate',
            message: 'This index number was already on the list.',
          });
        }
      }

      result.added = claimed.size;
      result.entries.sort((a, b) => a.line - b.line);

      await tx.query(
        `SELECT public.write_audit('approved_student.imported', 'approved_student', NULL, $1, $2)`,
        [JSON.stringify(result), actor.id],
      );
    });
  } else {
    await withActor(actor.id, async (tx) => {
      await tx.query(
        `SELECT public.write_audit('approved_student.imported', 'approved_student', NULL, $1, $2)`,
        [JSON.stringify(result), actor.id],
      );
    });
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* Registration approvals                                                       */
/* -------------------------------------------------------------------------- */

export interface RegistrationQuery {
  status?: RegistrationStatus;
  q?: string;
  page?: number;
  pageSize?: number;
}

interface RegistrationRow {
  id: string;
  index_number: string;
  display_name: string | null;
  email: string | null;
  programme: string | null;
  level: string | null;
  role: Role;
  registration_status: RegistrationStatus;
  rejection_reason: string | null;
  created_at: unknown;
  reviewed_at: unknown;
  reviewer_name: string | null;
}

function mapRegistration(row: RegistrationRow): RegistrationSummary {
  return {
    id: row.id,
    indexNumber: row.index_number,
    displayName: row.display_name,
    email: row.email,
    programme: row.programme,
    level: row.level,
    role: row.role,
    registrationStatus: row.registration_status,
    rejectionReason: row.rejection_reason,
    requestedAt: toIso(row.created_at),
    reviewedAt: toIsoOrNull(row.reviewed_at),
    reviewerName: row.reviewer_name,
  };
}

export async function listRegistrations(
  actor: Actor,
  query: RegistrationQuery = {},
): Promise<Paged<RegistrationSummary>> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can review registrations.');
  }

  const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
  const page = Math.max(query.page ?? 1, 1);

  const params: unknown[] = [];
  const conditions: string[] = [];
  const push = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (query.status) conditions.push(`p.registration_status = ${push(query.status)}`);
  if (query.q?.trim()) {
    const like = push(`%${query.q.trim()}%`);
    conditions.push(
      `(p.index_number ILIKE ${like} OR coalesce(p.display_name,'') ILIKE ${like} OR coalesce(p.email,'') ILIKE ${like})`,
    );
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = await withActor(actor.id, async (tx) => {
    const countResult = await tx.query<{ total: number | string }>(
      `SELECT count(*)::bigint AS total FROM public.profiles p ${where}`,
      params,
    );
    const listResult = await tx.query<RegistrationRow>(
      `SELECT p.id, p.index_number, p.display_name, p.email, p.programme, p.level,
              p.role, p.registration_status, p.rejection_reason, p.created_at,
              p.registration_reviewed_at AS reviewed_at,
              r.display_name AS reviewer_name
         FROM public.profiles p
         LEFT JOIN public.profile_directory r ON r.id = p.registration_reviewed_by
         ${where}
        ORDER BY
          CASE p.registration_status
            WHEN 'pending' THEN 0
            WHEN 'rejected' THEN 1
            ELSE 2
          END,
          p.created_at DESC
        LIMIT ${push(pageSize)} OFFSET ${push((page - 1) * pageSize)}`,
      params,
    );
    return { total: toNumber(countResult.rows[0]?.total ?? 0), rows: listResult.rows };
  });

  const total = rows.total;
  return {
    items: rows.rows.map(mapRegistration),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/**
 * Approve or reject a self-registration.
 *
 * The reviewer and the decision time are written to the profile itself, so the
 * decision survives even if the audit log is trimmed. RLS reads
 * `registration_status` directly, which means approval takes effect on the
 * account's very next request.
 */
export async function reviewRegistration(
  actor: Actor,
  profileId: string,
  decision: 'approved' | 'rejected',
  reason?: string | null,
  courseIds?: string[],
): Promise<RegistrationSummary> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can review registrations.');
  }
  if (decision !== 'approved' && decision !== 'rejected') {
    throw badRequest('Choose whether to approve or reject the registration.');
  }
  if (profileId === actor.id) {
    throw badRequest('You cannot review your own registration.');
  }

  const rejectionReason = decision === 'rejected' ? reason?.trim().slice(0, 500) || null : null;

  const row = await withActor(actor.id, async (tx) => {
    const found = await tx.query<{ role: Role; index_number: string }>(
      'SELECT role, index_number FROM public.profiles WHERE id = $1',
      [profileId],
    );
    const profile = found.rows[0];
    if (!profile) throw notFound('That registration could not be found.');
    if (profile.role === 'admin') {
      throw badRequest('Administrator accounts are not reviewed here.');
    }

    // A student only gains library access through course_enrollments. The
    // administrator chooses those courses explicitly at approval time; there
    // is no reliable programme/level mapping to infer them from.
    const initialCourseIds =
      decision === 'approved' && profile.role === 'student'
        ? parseInitialCourseIds(courseIds)
        : [];

    const updated = await tx.query<RegistrationRow>(
      `UPDATE public.profiles
          SET registration_status = $2,
              registration_reviewed_by = $3,
              registration_reviewed_at = now(),
              rejection_reason = $4
        WHERE id = $1
        RETURNING id, index_number, display_name, email, programme, level, role,
                  registration_status, rejection_reason, created_at,
                  registration_reviewed_at AS reviewed_at,
                  NULL::text AS reviewer_name`,
      [profileId, decision, actor.id, rejectionReason],
    );

    for (const courseId of initialCourseIds) {
      await enrollStudentInTransaction(
        tx,
        actor,
        courseId,
        profileId,
        new Date().toISOString().slice(0, 10),
      );
    }

    await tx.query(
      `SELECT public.write_audit($1, 'profile', $2, $3, $4)`,
      [
        decision === 'approved' ? 'registration.approved' : 'registration.rejected',
        profileId,
        JSON.stringify({
          indexNumber: profile.index_number,
          reason: rejectionReason,
          courseIds: initialCourseIds,
        }),
        actor.id,
      ],
    );

    return updated.rows[0];
  });

  return mapRegistration({ ...row, reviewer_name: actor.displayName });
}

function parseInitialCourseIds(courseIds: string[] | undefined): string[] {
  if (!courseIds || courseIds.length === 0) {
    throw badRequest('Choose at least one course for this student.');
  }

  const ids = [...new Set(courseIds.map((id) => id.trim()))];
  if (ids.length === 0 || ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
    throw badRequest('Choose valid courses for this student.');
  }
  return ids;
}

/* -------------------------------------------------------------------------- */
/* Student accounts                                                             */
/* -------------------------------------------------------------------------- */

export interface ProfileQuery {
  q?: string;
  role?: Role;
  status?: 'active' | 'suspended' | 'disabled';
  registrationStatus?: RegistrationStatus;
  page?: number;
  pageSize?: number;
}

export interface UnenrolledStudent {
  id: string;
  indexNumber: string;
  displayName: string | null;
  programme: string | null;
  level: string | null;
}

export async function listUnenrolledStudents(actor: Actor): Promise<UnenrolledStudent[]> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can manage accounts.');
  return withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      id: string;
      index_number: string;
      display_name: string | null;
      programme: string | null;
      level: string | null;
    }>(
      `SELECT p.id, p.index_number, p.display_name, p.programme, p.level
         FROM public.profiles p
        WHERE p.role = 'student'
          AND p.account_status = 'active'
          AND p.registration_status = 'approved'
          AND NOT EXISTS (
                SELECT 1 FROM public.course_enrollments e
                 WHERE e.student_id = p.id AND e.withdrawn_on IS NULL
          )
        ORDER BY p.created_at DESC`,
    );
    return result.rows.map((row) => ({
      id: row.id,
      indexNumber: row.index_number,
      displayName: row.display_name,
      programme: row.programme,
      level: row.level,
    }));
  });
}

export async function listProfiles(actor: Actor, query: ProfileQuery = {}): Promise<Paged<ProfileSummary>> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can manage accounts.');

  const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
  const page = Math.max(query.page ?? 1, 1);

  const params: unknown[] = [];
  const conditions: string[] = [];
  const push = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (query.q?.trim()) {
    const like = push(`%${query.q.trim()}%`);
    conditions.push(
      `(p.index_number ILIKE ${like} OR coalesce(p.display_name,'') ILIKE ${like} OR coalesce(p.email,'') ILIKE ${like})`,
    );
  }
  if (query.role) conditions.push(`p.role = ${push(query.role)}`);
  if (query.status) conditions.push(`p.account_status = ${push(query.status)}`);
  if (query.registrationStatus) {
    conditions.push(`p.registration_status = ${push(query.registrationStatus)}`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = await withActor(actor.id, async (tx) => {
    const countResult = await tx.query<{ total: number | string }>(
      `SELECT count(*)::bigint AS total FROM public.profiles p ${where}`,
      params,
    );
    const listResult = await tx.query<{
      id: string;
      index_number: string;
      display_name: string | null;
      email: string | null;
      programme: string | null;
      level: string | null;
      role: Role;
      account_status: 'active' | 'suspended' | 'disabled';
      registration_status: RegistrationStatus;
      rejection_reason: string | null;
      created_at: unknown;
      updated_at: unknown;
      last_active_at: unknown;
      assigned_courses: unknown;
    }>(
      `SELECT p.id, p.index_number, p.display_name, p.email, p.programme, p.level,
              p.role, p.account_status, p.registration_status, p.rejection_reason,
              p.created_at, p.updated_at,
              (SELECT max(s.last_used_at) FROM public.sessions s WHERE s.profile_id = p.id) AS last_active_at,
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'id', c.id,
                    'courseName', c.course_name,
                    'courseCode', c.course_code
                ))
                  FROM public.course_representatives cr
                  JOIN public.courses c ON c.id = cr.course_id
                 WHERE cr.profile_id = p.id AND cr.revoked_at IS NULL
              ), '[]'::jsonb) AS assigned_courses
         FROM public.profiles p
         ${where}
        ORDER BY p.created_at DESC
        LIMIT ${push(pageSize)} OFFSET ${push((page - 1) * pageSize)}`,
      params,
    );
    return { total: toNumber(countResult.rows[0]?.total ?? 0), rows: listResult.rows };
  });

  const total = rows.total;
  return {
    items: rows.rows.map((row) => ({
      id: row.id,
      indexNumber: row.index_number,
      displayName: row.display_name,
      email: row.email,
      programme: row.programme,
      level: row.level,
      role: row.role,
      accountStatus: row.account_status,
      registrationStatus: row.registration_status,
      rejectionReason: row.rejection_reason,
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
      lastActiveAt: toIsoOrNull(row.last_active_at),
      assignedCourses: (row.assigned_courses as ProfileSummary['assignedCourses']) ?? [],
    })),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function setAccountStatus(
  actor: Actor,
  profileId: string,
  status: 'active' | 'suspended' | 'disabled',
): Promise<void> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can manage accounts.');

  if (profileId === actor.id && status !== 'active') {
    throw badRequest('You cannot suspend or disable your own account.');
  }

  await withActor(actor.id, async (tx) => {
    const result = await tx.query(
      `UPDATE public.profiles SET account_status = $2 WHERE id = $1`,
      [profileId, status],
    );
    if (result.rowCount === 0) throw notFound('That account could not be found.');
    await tx.query(
      `SELECT public.write_audit('profile.status_changed', 'profile', $1, $2, $3)`,
      [profileId, JSON.stringify({ status }), actor.id],
    );
  });

  if (status !== 'active') {
    // Session rows belong to the target profile, not the administrator. The
    // RLS delete policy filters them out under `classvault_app`, so revoke
    // through the owner connection like every other session-invalidation path.
    await destroyAllSessions(profileId);
  }
}

/**
 * Change a user's role.
 *
 * The web interface can only move a user between `student` and `course_rep`.
 * The `admin` role is granted exclusively through the documented provisioning
 * script, so nobody can hand themselves administrator rights over the web.
 */
export async function setProfileRole(
  actor: Actor,
  profileId: string,
  role: Role,
): Promise<void> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can change roles.');
  if (role === 'admin') {
    throw badRequest(
      'The administrator role cannot be granted from the web interface. Use the documented provisioning script.',
    );
  }
  if (profileId === actor.id) {
    throw badRequest('You cannot change your own role.');
  }

  await withActor(actor.id, async (tx) => {
    const result = await tx.query('UPDATE public.profiles SET role = $2 WHERE id = $1', [
      profileId,
      role,
    ]);
    if (result.rowCount === 0) throw notFound('That account could not be found.');
    await tx.query(
      `SELECT public.write_audit('profile.role_changed', 'profile', $1, $2, $3)`,
      [profileId, JSON.stringify({ role }), actor.id],
    );
  });
}

/**
 * Change the index number on an account.
 *
 * This lets an administrator keep a dedicated admin sign-in separate from
 * their student identity: rename the admin account to an administrative
 * index, then register as a student with the real index number. Any
 * approved-list entry tied to the old index number is released, so the real
 * holder can claim it through normal registration.
 */
export async function changeProfileIndexNumber(
  actor: Actor,
  profileId: string,
  indexNumber: string,
): Promise<void> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can change index numbers.');
  }

  const next = normaliseIndexNumber(indexNumber ?? '');
  if (!isValidIndexNumber(next)) {
    throw badRequest('Enter a valid index number.');
  }

  await withActor(actor.id, async (tx) => {
    const found = await tx.query<{
      index_number: string;
      role: Role;
      approved_student_id: string | null;
    }>(
      `SELECT index_number, role, approved_student_id
         FROM public.profiles
        WHERE id = $1`,
      [profileId],
    );
    const profile = found.rows[0];
    if (!profile) throw notFound('That account could not be found.');

    if (profile.index_number === next) return;

    const clash = await tx.query<{ id: string }>(
      'SELECT id FROM public.profiles WHERE index_number = $1 AND id <> $2',
      [next, profileId],
    );
    if (clash.rows.length > 0) {
      throw conflict('That index number is already used by another account.');
    }

    // Release the approved-list entry this account was holding. The real
    // holder can then register (or reclaim it) with their own account.
    if (profile.approved_student_id) {
      await tx.query(
        'UPDATE public.approved_students SET claimed_at = NULL WHERE id = $1',
        [profile.approved_student_id],
      );
    }
    await tx.query(
      `UPDATE public.approved_students
          SET claimed_at = NULL
        WHERE index_number = $1`,
      [profile.index_number],
    );

    await tx.query(
      `UPDATE public.profiles
          SET index_number = $2,
              approved_student_id = NULL
        WHERE id = $1`,
      [profileId, next],
    );

    await tx.query(
      `SELECT public.write_audit('profile.index_number_changed', 'profile', $1, $2, $3)`,
      [
        profileId,
        JSON.stringify({ from: profile.index_number, to: next, role: profile.role }),
        actor.id,
      ],
    );
  });
}

/**
 * Delete an account.
 *
 * The approved index number survives, and is released so the holder can
 * register again with a fresh password. Sessions, bookmarks, downloads and
 * requests are removed by the foreign-key cascades; an account that uploaded
 * materials is refused (deleting those files is a separate, deliberate action).
 */
export async function deleteProfile(actor: Actor, profileId: string): Promise<void> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can delete accounts.');
  if (profileId === actor.id) throw badRequest('You cannot delete your own account.');

  await withActor(actor.id, async (tx) => {
    const found = await tx.query<{
      index_number: string;
      display_name: string | null;
      role: Role;
      approved_student_id: string | null;
    }>(
      `SELECT index_number, display_name, role, approved_student_id
         FROM public.profiles
        WHERE id = $1`,
      [profileId],
    );
    const profile = found.rows[0];
    if (!profile) throw notFound('That account could not be found.');

    const uploaded = await tx.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.materials WHERE uploaded_by = $1',
      [profileId],
    );
    if ((uploaded.rows[0]?.count ?? 0) > 0) {
      throw badRequest(
        'This account has uploaded materials. Delete those materials before deleting the account.',
      );
    }

    if (profile.approved_student_id) {
      await tx.query(
        'UPDATE public.approved_students SET claimed_at = NULL WHERE id = $1',
        [profile.approved_student_id],
      );
    }

    await tx.query('DELETE FROM public.profiles WHERE id = $1', [profileId]);

    await tx.query(
      `SELECT public.write_audit('profile.deleted', 'profile', NULL, $1, $2)`,
      [
        JSON.stringify({
          indexNumber: profile.index_number,
          displayName: profile.display_name,
          role: profile.role,
        }),
        actor.id,
      ],
    );
  });
}

/* -------------------------------------------------------------------------- */
/* Course representatives                                                       */
/* -------------------------------------------------------------------------- */

export async function listCourseRepresentatives(actor: Actor): Promise<CourseRepresentative[]> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can manage course representatives.');
  }

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      id: string;
      profile_id: string;
      display_name: string | null;
      index_number: string;
      course_id: string;
      course_name: string;
      course_code: string | null;
      assigned_at: unknown;
      assigned_by_name: string | null;
      revoked_at: unknown;
    }>(
      `SELECT cr.id, cr.profile_id, p.display_name, p.index_number,
              cr.course_id, c.course_name, c.course_code,
              cr.assigned_at, ab.display_name AS assigned_by_name, cr.revoked_at
         FROM public.course_representatives cr
         JOIN public.profiles p ON p.id = cr.profile_id
         JOIN public.courses c ON c.id = cr.course_id
         LEFT JOIN public.profile_directory ab ON ab.id = cr.assigned_by
        ORDER BY c.course_name ASC, p.index_number ASC`,
    );
    return result.rows;
  });

  return rows.map((row) => ({
    id: row.id,
    profileId: row.profile_id,
    displayName: row.display_name,
    indexNumber: row.index_number,
    courseId: row.course_id,
    courseName: row.course_name,
    courseCode: row.course_code,
    assignedAt: toIso(row.assigned_at),
    assignedByName: row.assigned_by_name,
    revokedAt: toIsoOrNull(row.revoked_at),
  }));
}

/** Assign the course representative role for one or more courses. */
export async function assignCourseRepresentative(
  actor: Actor,
  profileId: string,
  courseIds: string[],
): Promise<void> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can appoint course representatives.');
  }
  if (!Array.isArray(courseIds) || courseIds.length === 0) {
    throw badRequest('Choose at least one course.');
  }
  if (courseIds.includes(actor.id)) {
    throw badRequest('You cannot appoint yourself.');
  }

  await withActor(actor.id, async (tx) => {
    const profile = await tx.query<{ role: Role; account_status: string }>(
      'SELECT role, account_status FROM public.profiles WHERE id = $1',
      [profileId],
    );
    const row = profile.rows[0];
    if (!row) throw notFound('That student could not be found.');
    if (row.account_status !== 'active') {
      throw badRequest('That account is not active.');
    }
    if (row.role === 'admin') {
      throw badRequest('Administrators already have full upload rights.');
    }

    for (const courseId of courseIds) {
      const inserted = await tx.query(
        `INSERT INTO public.course_representatives (profile_id, course_id, assigned_by)
         VALUES ($1, $2, $3)
         ON CONFLICT (profile_id, course_id) WHERE revoked_at IS NULL
         DO UPDATE SET revoked_at = NULL, revoked_by = NULL, assigned_by = EXCLUDED.assigned_by,
                       assigned_at = now()
         RETURNING id`,
        [profileId, courseId, actor.id],
      );
      if (inserted.rowCount === 0) {
        throw conflict('That representative is already assigned to this course.');
      }
    }

    if (row.role !== 'course_rep') {
      await tx.query(`UPDATE public.profiles SET role = 'course_rep' WHERE id = $1`, [profileId]);
    }

    await tx.query(
      `SELECT public.write_audit('role.course_rep_assigned', 'profile', $1, $2, $3)`,
      [profileId, JSON.stringify({ courseIds }), actor.id],
    );
  });
}

/** Revoke a representative's assignment. Takes effect immediately. */
export async function revokeCourseRepresentative(
  actor: Actor,
  assignmentId: string,
): Promise<void> {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can revoke course representatives.');
  }

  await withActor(actor.id, async (tx) => {
    const found = await tx.query<{ profile_id: string; course_id: string }>(
      `UPDATE public.course_representatives
          SET revoked_at = now(), revoked_by = $2
        WHERE id = $1 AND revoked_at IS NULL
        RETURNING profile_id, course_id`,
      [assignmentId, actor.id],
    );
    const assignment = found.rows[0];
    if (!assignment) {
      throw notFound('That assignment could not be found, or has already been revoked.');
    }

    // If no active assignment remains, the user is no longer a representative.
    const remaining = await tx.query<{ count: number | string }>(
      `SELECT count(*)::bigint AS count FROM public.course_representatives
        WHERE profile_id = $1 AND revoked_at IS NULL`,
      [assignment.profile_id],
    );
    if (toNumber(remaining.rows[0]?.count ?? 0) === 0) {
      await tx.query(
        `UPDATE public.profiles SET role = 'student' WHERE id = $1 AND role = 'course_rep'`,
        [assignment.profile_id],
      );
      await tx.query(
        `SELECT public.write_audit('role.course_rep_revoked', 'profile', $1, $2, $3)`,
        [assignment.profile_id, JSON.stringify({ courseId: assignment.course_id }), actor.id],
      );
    } else {
      await tx.query(
        `SELECT public.write_audit('role.course_rep_assignment_revoked', 'course_representative', $1, $2, $3)`,
        [assignmentId, JSON.stringify({ profileId: assignment.profile_id }), actor.id],
      );
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Audit log                                                                    */
/* -------------------------------------------------------------------------- */

export interface AuditQuery {
  action?: string;
  actorId?: string;
  page?: number;
  pageSize?: number;
}

export async function listAuditLogs(actor: Actor, query: AuditQuery = {}): Promise<Paged<AuditEntry>> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can read the activity log.');

  const pageSize = Math.min(Math.max(query.pageSize ?? 30, 1), 100);
  const page = Math.max(query.page ?? 1, 1);

  const params: unknown[] = [];
  const conditions: string[] = [];
  const push = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (query.action?.trim()) conditions.push(`a.action = ${push(query.action.trim())}`);
  if (query.actorId) conditions.push(`a.actor_id = ${push(query.actorId)}`);

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = await withActor(actor.id, async (tx) => {
    const countResult = await tx.query<{ total: number | string }>(
      `SELECT count(*)::bigint AS total FROM public.audit_logs a ${where}`,
      params,
    );
    const listResult = await tx.query<{
      id: string;
      actor_id: string | null;
      actor_name: string | null;
      actor_role: Role | null;
      action: string;
      entity_type: string | null;
      entity_id: string | null;
      details: Record<string, unknown>;
      ip_address: string | null;
      created_at: unknown;
    }>(
      `SELECT a.id, a.actor_id, d.display_name AS actor_name, a.actor_role, a.action,
              a.entity_type, a.entity_id, a.details, a.ip_address, a.created_at
         FROM public.audit_logs a
         LEFT JOIN public.profile_directory d ON d.id = a.actor_id
         ${where}
        ORDER BY a.created_at DESC
        LIMIT ${push(pageSize)} OFFSET ${push((page - 1) * pageSize)}`,
      params,
    );
    return { total: toNumber(countResult.rows[0]?.total ?? 0), rows: listResult.rows };
  });

  const total = rows.total;
  return {
    items: rows.rows.map((row) => ({
      id: row.id,
      actorId: row.actor_id,
      actorName: row.actor_name,
      actorRole: row.actor_role,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      details: row.details ?? {},
      ipAddress: row.ip_address,
      createdAt: toIso(row.created_at),
    })),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/* -------------------------------------------------------------------------- */
/* Statistics and settings                                                      */
/* -------------------------------------------------------------------------- */

export interface AdminStats {
  students: number;
  representatives: number;
  admins: number;
  registeredProfiles: number;
  pendingRegistrations: number;
  approvedMaterials: number;
  pendingMaterials: number;
  rejectedMaterials: number;
  activeCourses: number;
  downloads: number;
  openRequests: number;
}

export async function getAdminStats(actor: Actor): Promise<AdminStats> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can view statistics.');

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      students: number | string;
      representatives: number | string;
      admins: number | string;
      registered_profiles: number | string;
      pending_registrations: number | string;
      approved_materials: number | string;
      pending_materials: number | string;
      rejected_materials: number | string;
      active_courses: number | string;
      downloads: number | string;
      open_requests: number | string;
    }>(
      `SELECT
        (SELECT count(*) FROM public.profiles WHERE role = 'student')                        AS students,
        (SELECT count(*) FROM public.profiles WHERE role = 'course_rep')                     AS representatives,
        (SELECT count(*) FROM public.profiles WHERE role = 'admin')                          AS admins,
        (SELECT count(*) FROM public.profiles)                                             AS registered_profiles,
        (SELECT count(*) FROM public.profiles WHERE registration_status = 'pending')        AS pending_registrations,
        (SELECT count(*) FROM public.materials WHERE status = 'approved')                   AS approved_materials,
        (SELECT count(*) FROM public.materials WHERE status = 'pending')                    AS pending_materials,
        (SELECT count(*) FROM public.materials WHERE status = 'rejected')                   AS rejected_materials,
        (SELECT count(*) FROM public.courses WHERE status = 'active')                       AS active_courses,
        (SELECT count(*) FROM public.download_events)                                       AS downloads,
        (SELECT count(*) FROM public.material_requests WHERE status IN ('open','in_progress')) AS open_requests`,
    );
    return result.rows;
  });

  const row = rows[0];
  return {
    students: toNumber(row?.students ?? 0),
    representatives: toNumber(row?.representatives ?? 0),
    admins: toNumber(row?.admins ?? 0),
    registeredProfiles: toNumber(row?.registered_profiles ?? 0),
    pendingRegistrations: toNumber(row?.pending_registrations ?? 0),
    approvedMaterials: toNumber(row?.approved_materials ?? 0),
    pendingMaterials: toNumber(row?.pending_materials ?? 0),
    rejectedMaterials: toNumber(row?.rejected_materials ?? 0),
    activeCourses: toNumber(row?.active_courses ?? 0),
    downloads: toNumber(row?.downloads ?? 0),
    openRequests: toNumber(row?.open_requests ?? 0),
  };
}

export interface SettingEntry {
  key: string;
  value: Record<string, unknown>;
  description: string | null;
  updatedAt: string;
}

export async function listSettings(actor: Actor): Promise<SettingEntry[]> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can manage settings.');

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      key: string;
      value: Record<string, unknown>;
      description: string | null;
      updated_at: unknown;
    }>(
      `SELECT key, value,
              coalesce(value ->> 'description', NULL) AS description,
              updated_at
         FROM public.settings
        ORDER BY key ASC`,
    );
    return result.rows;
  });

  return rows.map((row) => ({
    key: row.key,
    value: row.value ?? {},
    description: row.description,
    updatedAt: toIso(row.updated_at),
  }));
}

export async function updateSetting(
  actor: Actor,
  key: string,
  enabled: boolean,
): Promise<void> {
  if (actor.role !== 'admin') throw forbidden('Only an administrator can manage settings.');

  await withActor(actor.id, async (tx) => {
    const result = await tx.query(
      `UPDATE public.settings
          SET value = jsonb_set(value, '{enabled}', to_jsonb($2::boolean), true),
              updated_at = now(), updated_by = $3
        WHERE key = $1`,
      [key, enabled, actor.id],
    );
    if (result.rowCount === 0) {
      throw notFound('That setting does not exist.');
    }
    await tx.query(
      `SELECT public.write_audit('settings.updated', 'setting', $1, $2, $3)`,
      [key, JSON.stringify({ enabled }), actor.id],
    );
  });
}
