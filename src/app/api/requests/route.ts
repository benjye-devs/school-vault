import { z } from 'zod';
import { createRequest, listRequests } from '@/server/services/requests';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const schema = z.object({
  kind: z.enum(['missing_material', 'report', 'removal_request']).default('missing_material'),
  title: z.string().min(1, 'Describe what is missing or wrong.').max(300),
  courseId: z.string().optional().nullable(),
  academicYear: z.string().max(20).optional().nullable(),
  semester: z.number().int().min(1).max(3).optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
  materialId: z.string().optional().nullable(),
});

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const status = url.searchParams.get('status') ?? undefined;
    const kind = url.searchParams.get('kind') ?? undefined;
    const page = Number.parseInt(url.searchParams.get('page') ?? '1', 10);

    const result = await listRequests(actor, {
      status: status as never,
      kind: kind as never,
      page: Number.isFinite(page) ? page : 1,
    });
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Raise a request for missing material, or report a wrong file.
 *
 * Students may use this. It never creates a material and never grants upload
 * rights.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();

    const limit = await rateLimit(
      `request:${actor.id}`,
      RATE_LIMITS.request.limit,
      RATE_LIMITS.request.windowSeconds,
    );
    if (!limit.allowed) {
      return json({ ok: false, error: 'Too many requests. Please try again later.' }, { status: 429 });
    }

    const body = await parseBody(request, schema);
    const created = await createRequest(actor, {
      kind: body.kind,
      title: body.title,
      courseId: body.courseId ?? null,
      academicYear: body.academicYear ?? null,
      semester: body.semester ?? null,
      notes: body.notes ?? null,
      materialId: body.materialId ?? null,
    });

    return json({ ok: true, request: created }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
