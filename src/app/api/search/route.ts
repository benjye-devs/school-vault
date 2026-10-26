import { requireActor } from '@/server/auth/guards';
import { errorResponse, json } from '@/server/http';
import { globalSearch, parseSearchType } from '@/server/services/search';

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const { searchParams } = new URL(request.url);
    const q = searchParams.get('q') ?? '';
    const type = parseSearchType(searchParams.get('type'));

    const results = await globalSearch(actor, q, { limit: 30, type });
    return json(results);
  } catch (error) {
    return errorResponse(error);
  }
}
