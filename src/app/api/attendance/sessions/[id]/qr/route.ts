import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { generateQRToken } from '@/server/services/attendance';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    // Every call rotates the token: generating always replaces the previous
    // one, so there is no separate "regenerate" mode.
    const result = await generateQRToken(actor, id);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
