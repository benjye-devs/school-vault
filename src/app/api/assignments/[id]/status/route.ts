import { z } from 'zod';
import { setAssignmentStatus } from '@/server/services/assignments';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  status: z.enum(['draft', 'published', 'archived']),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);
    const assignment = await setAssignmentStatus(actor, id, body.status);
    const message =
      body.status === 'published'
        ? 'The assignment has been published.'
        : body.status === 'archived'
          ? 'The assignment has been archived.'
          : 'The assignment has been moved back to draft.';
    return json({ ok: true, message, assignment });
  } catch (error) {
    return errorResponse(error);
  }
}
