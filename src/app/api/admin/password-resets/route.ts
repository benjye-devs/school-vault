import { listResetRequests } from '@/server/services/auth';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    const requests = await listResetRequests(actor);
    return json({ ok: true, requests });
  } catch (error) {
    return errorResponse(error);
  }
}
