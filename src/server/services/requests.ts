/**
 * Material requests and reports.
 *
 * Students use this to ask for missing slides or to report a wrong or
 * outdated file. It never creates a material and never grants upload rights.
 */
import type { Actor, MaterialRequest, Paged, RequestKind, RequestStatus } from '@/lib/types';
import { withActor } from '@/server/db/client';
import { toIso, toIsoOrNull, toNumber } from '@/server/db/values';
import { badRequest, forbidden, notFound } from '@/server/errors';

interface RequestRow {
  id: string;
  kind: RequestKind;
  status: RequestStatus;
  requester_id: string;
  requester_name: string | null;
  course_id: string | null;
  course_name: string | null;
  academic_year: string | null;
  semester: number | null;
  title: string;
  notes: string | null;
  material_id: string | null;
  handled_by: string | null;
  handled_at: unknown;
  created_at: unknown;
  updated_at: unknown;
}

function mapRequest(row: RequestRow): MaterialRequest {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    requesterId: row.requester_id,
    requesterName: row.requester_name,
    courseId: row.course_id,
    courseName: row.course_name,
    academicYear: row.academic_year,
    semester: row.semester === null ? null : Number(row.semester),
    title: row.title,
    notes: row.notes,
    materialId: row.material_id,
    handledBy: row.handled_by,
    handledAt: toIsoOrNull(row.handled_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

const SELECT_REQUEST = `
  SELECT r.id, r.kind, r.status, r.requester_id, d.display_name AS requester_name,
         r.course_id, c.course_name, r.academic_year, r.semester, r.title, r.notes,
         r.material_id, r.handled_by, r.handled_at, r.created_at, r.updated_at
    FROM public.material_requests r
    LEFT JOIN public.courses c ON c.id = r.course_id
    LEFT JOIN public.profile_directory d ON d.id = r.requester_id
`;

export interface CreateRequestInput {
  kind: RequestKind;
  title: string;
  courseId?: string | null;
  academicYear?: string | null;
  semester?: number | null;
  notes?: string | null;
  materialId?: string | null;
}

export async function createRequest(
  actor: Actor,
  input: CreateRequestInput,
): Promise<MaterialRequest> {
  const title = input.title?.trim();
  if (!title) throw badRequest('Please describe what is missing or wrong.');

  if (input.materialId) {
    // The referenced material must be visible to the requester.
    const visible = await withActor(actor.id, async (tx) => {
      const result = await tx.query(
        'SELECT public.can_view_material($1) AS visible',
        [input.materialId],
      );
      return result.rows[0]?.visible ?? false;
    });
    if (!visible) {
      throw notFound('That material could not be found.');
    }
  }

  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.material_requests
         (kind, status, requester_id, course_id, academic_year, semester, title, notes, material_id)
       VALUES ($1,'open',$2,$3,$4,$5,$6,$7,$8)
       RETURNING id`,
      [
        input.kind,
        actor.id,
        input.courseId || null,
        input.academicYear?.trim() || null,
        input.semester ?? null,
        title,
        input.notes?.trim() || null,
        input.materialId || null,
      ],
    );
    await tx.query(
      `SELECT public.write_audit('request.created', 'material_request', $1, $2, $3)`,
      [
        result.rows[0].id,
        JSON.stringify({ kind: input.kind, title, courseId: input.courseId ?? null }),
        actor.id,
      ],
    );
    return result.rows;
  });

  return getRequest(actor, rows[0].id);
}

export async function getRequest(actor: Actor, requestId: string): Promise<MaterialRequest> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<RequestRow>(`${SELECT_REQUEST} WHERE r.id = $1`, [requestId]);
    return result.rows;
  });
  const row = rows[0];
  if (!row) throw notFound('That request could not be found.');
  return mapRequest(row);
}

export interface RequestQuery {
  status?: RequestStatus;
  kind?: RequestKind;
  courseId?: string;
  mine?: boolean;
  page?: number;
  pageSize?: number;
}

export async function listRequests(
  actor: Actor,
  query: RequestQuery = {},
): Promise<Paged<MaterialRequest>> {
  const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
  const page = Math.max(query.page ?? 1, 1);

  const params: unknown[] = [];
  const conditions: string[] = [];
  const push = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (query.status) conditions.push(`r.status = ${push(query.status)}`);
  if (query.kind) conditions.push(`r.kind = ${push(query.kind)}`);
  if (query.courseId) conditions.push(`r.course_id = ${push(query.courseId)}`);
  if (query.mine) conditions.push(`r.requester_id = ${push(actor.id)}`);

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = await withActor(actor.id, async (tx) => {
    const countResult = await tx.query<{ total: number | string }>(
      `SELECT count(*)::bigint AS total FROM public.material_requests r ${where}`,
      params,
    );
    const listResult = await tx.query<RequestRow>(
      `${SELECT_REQUEST} ${where}
       ORDER BY
         CASE r.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
         r.created_at DESC
       LIMIT ${push(pageSize)} OFFSET ${push((page - 1) * pageSize)}`,
      params,
    );
    return { total: toNumber(countResult.rows[0]?.total ?? 0), rows: listResult.rows };
  });

  const total = rows.total;
  return {
    items: rows.rows.map(mapRequest),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export interface UpdateRequestInput {
  status?: RequestStatus;
  notes?: string | null;
  materialId?: string | null;
}

export async function updateRequest(
  actor: Actor,
  requestId: string,
  input: UpdateRequestInput,
): Promise<MaterialRequest> {
  if (actor.role === 'student') {
    throw forbidden('Only an administrator or course representative can update a request.');
  }

  const request = await getRequest(actor, requestId);

  if (actor.role === 'course_rep') {
    const allowed = await withActor(actor.id, async (tx) => {
      const result = await tx.query<{ allowed: boolean }>(
        'SELECT public.is_representative_for($1) AS allowed',
        [request.courseId],
      );
      return result.rows[0]?.allowed ?? false;
    });
    if (!allowed) {
      throw forbidden('You are not a representative for the course this request belongs to.');
    }
  }

  const updates: string[] = [];
  const params: unknown[] = [requestId];
  const push = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (input.status !== undefined) {
    if (input.status === 'rejected' && actor.role !== 'admin') {
      throw forbidden('Only an administrator can reject a request.');
    }
    updates.push(`status = ${push(input.status)}`);
    updates.push(`handled_by = ${push(actor.id)}`);
    updates.push('handled_at = now()');
  }
  if (input.notes !== undefined) {
    updates.push(`notes = ${push(input.notes?.trim() || null)}`);
  }
  if (input.materialId !== undefined) {
    updates.push(`material_id = ${push(input.materialId || null)}`);
  }

  if (updates.length === 0) return request;

  await withActor(actor.id, async (tx) => {
    await tx.query(`UPDATE public.material_requests SET ${updates.join(', ')} WHERE id = $1`, params);
    await tx.query(
      `SELECT public.write_audit('request.updated', 'material_request', $1, $2, $3)`,
      [
        requestId,
        JSON.stringify({
          status: input.status ?? null,
          previousStatus: request.status,
          linkedMaterial: input.materialId ?? null,
        }),
        actor.id,
      ],
    );
  });

  return getRequest(actor, requestId);
}
