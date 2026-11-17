import { listNotifications } from '@/server/services/notifications';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

/** The signed-in user's notification inbox, newest first. */
export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const page = Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1;
    const unreadOnly = url.searchParams.get('filter') === 'unread';
    const result = await listNotifications(actor, { page, pageSize: 20, unreadOnly });
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
