import { deleteAnswer } from '@/server/services/material-questions';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

/** Delete an answer. Its author or an administrator only. */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    await deleteAnswer(actor, id);
    return json({ ok: true, message: 'The answer has been deleted.' });
  } catch (error) {
    return errorResponse(error);
  }
}
