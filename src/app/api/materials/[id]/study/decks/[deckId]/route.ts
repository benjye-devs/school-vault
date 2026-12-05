import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { deleteDeck, getDeck, renameDeck } from '@/server/services/study-workspace';

const schema = z.object({
  name: z.string().trim().min(1, 'Give the deck a name.').max(120),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; deckId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, deckId } = await context.params;
    const deck = await getDeck(actor, id, deckId);
    return json({ ok: true, deck });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; deckId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, deckId } = await context.params;
    const body = await parseBody(request, schema);
    const deck = await renameDeck(actor, id, deckId, body.name);
    return json({ ok: true, deck });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; deckId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, deckId } = await context.params;
    await deleteDeck(actor, id, deckId);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
