import { z } from 'zod';
import { updateRequest } from '@/server/services/requests';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  status: z.enum(['open', 'in_progress', 'fulfilled', 'rejected']).optional(),
  notes: z.string().max(2000).nullable().optional(),
  materialId: z.string().nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);
    const updated = await updateRequest(actor, id, body);
    return json({ ok: true, request: updated });
  } catch (error) {
    return errorResponse(error);
  }
}
