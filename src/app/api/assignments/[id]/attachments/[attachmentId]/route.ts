import { removeAttachment } from '@/server/services/assignments';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; attachmentId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, attachmentId } = await context.params;
    await removeAttachment(actor, id, attachmentId);
    return json({ ok: true, message: 'The attachment has been removed.' });
  } catch (error) {
    return errorResponse(error);
  }
}
