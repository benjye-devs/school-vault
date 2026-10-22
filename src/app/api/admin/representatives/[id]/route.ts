import { revokeCourseRepresentative } from '@/server/services/admin';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

/** Revoke a course representative assignment. Takes effect immediately. */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    await revokeCourseRepresentative(actor, id);
    return json({ ok: true, message: 'The assignment has been revoked.' });
  } catch (error) {
    return errorResponse(error);
  }
}
