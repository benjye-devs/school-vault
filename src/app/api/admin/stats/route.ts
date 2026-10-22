import { getAdminStats } from '@/server/services/admin';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    const stats = await getAdminStats(actor);
    return json({ ok: true, stats });
  } catch (error) {
    return errorResponse(error);
  }
}
