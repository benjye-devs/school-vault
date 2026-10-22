import { listAuditLogs } from '@/server/services/admin';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const page = await listAuditLogs(actor, {
      action: url.searchParams.get('action') ?? undefined,
      page: Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1,
    });
    return json({ ok: true, ...page });
  } catch (error) {
    return errorResponse(error);
  }
}
