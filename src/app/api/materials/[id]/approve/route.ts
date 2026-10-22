import { z } from 'zod';
import { approveMaterial } from '@/server/services/materials';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  note: z.string().max(1000).optional().nullable(),
});

/** Approve a submission. Administrators only. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);
    const material = await approveMaterial(actor, id, body.note ?? null);
    return json({ ok: true, material });
  } catch (error) {
    return errorResponse(error);
  }
}
