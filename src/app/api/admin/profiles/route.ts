import { listProfiles } from '@/server/services/admin';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const page = await listProfiles(actor, {
      q: url.searchParams.get('q') ?? undefined,
      role: (url.searchParams.get('role') as never) ?? undefined,
      status: (url.searchParams.get('status') as never) ?? undefined,
      page: Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1,
    });
    return json({ ok: true, ...page });
  } catch (error) {
    return errorResponse(error);
  }
}
