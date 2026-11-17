import { markAllNotificationsRead } from '@/server/services/notifications';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

/** Mark every unread notification belonging to the caller as read. */
export async function POST(): Promise<Response> {
  try {
    const actor = await requireActor();
    const updated = await markAllNotificationsRead(actor);
    return json({ ok: true, updated });
  } catch (error) {
    return errorResponse(error);
  }
}
