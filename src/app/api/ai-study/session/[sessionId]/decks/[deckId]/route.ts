import { requireActor } from '@/server/auth/guards';
import { errorResponse, json } from '@/server/http';
import { deleteIndependentDeck, getIndependentDeck } from '@/server/services/ai-study-hub';

export async function GET(
  _request: Request,
  context: { params: Promise<{ sessionId: string; deckId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId, deckId } = await context.params;
    const deck = await getIndependentDeck(actor, sessionId, deckId);
    return json({ ok: true, deck });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ sessionId: string; deckId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId, deckId } = await context.params;
    await deleteIndependentDeck(actor, sessionId, deckId);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
