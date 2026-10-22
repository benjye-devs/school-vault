import { z } from 'zod';
import { rejectMaterial } from '@/server/services/materials';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  feedback: z.string().min(1, 'Please give a reason for the rejection.').max(2000),
});

/** Reject a submission with feedback for the uploader. Administrators only. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);
    const material = await rejectMaterial(actor, id, body.feedback);
    return json({ ok: true, material });
  } catch (error) {
    return errorResponse(error);
  }
}
