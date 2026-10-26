import { z } from 'zod';
import { deleteQuestion, setQuestionResolved } from '@/server/services/material-questions';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const patchSchema = z.object({
  isResolved: z.boolean(),
});

/** Mark a question resolved, or reopen it. Representatives and administrators. */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, patchSchema);
    await setQuestionResolved(actor, id, body.isResolved);
    return json({ ok: true, isResolved: body.isResolved });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Delete a question. Its author or an administrator only. */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    await deleteQuestion(actor, id);
    return json({ ok: true, message: 'The question has been deleted.' });
  } catch (error) {
    return errorResponse(error);
  }
}
