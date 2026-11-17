import { z } from 'zod';
import { deleteNotification, setNotificationRead } from '@/server/services/notifications';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  read: z.boolean().optional(),
});

/** Mark one of the caller's notifications read (or unread). */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);
    const notification = await setNotificationRead(actor, id, body.read ?? true);
    return json({ ok: true, notification });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Dismiss one of the caller's notifications. */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    await deleteNotification(actor, id);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
