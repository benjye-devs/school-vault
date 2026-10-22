import { z } from 'zod';
import { toggleBookmark } from '@/server/services/materials';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  bookmarked: z.boolean(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);
    const bookmarked = await toggleBookmark(actor, id, body.bookmarked);
    return json({ ok: true, bookmarked });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    await toggleBookmark(actor, id, false);
    return json({ ok: true, bookmarked: false });
  } catch (error) {
    return errorResponse(error);
  }
}
