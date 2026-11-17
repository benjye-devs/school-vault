import { countUnreadNotifications } from '@/server/services/notifications';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

/** Used by the header bell; deliberately tiny and never cached. */
export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    const unread = await countUnreadNotifications(actor);
    return json({ ok: true, unread });
  } catch (error) {
    return errorResponse(error);
  }
}
