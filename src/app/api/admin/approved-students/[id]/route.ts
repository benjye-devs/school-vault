import { z } from 'zod';
import { setApprovedStudentApproval } from '@/server/services/admin';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  approved: z.boolean(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);
    await setApprovedStudentApproval(actor, id, body.approved);
    return json({ ok: true, message: 'The approval has been updated.' });
  } catch (error) {
    return errorResponse(error);
  }
}
