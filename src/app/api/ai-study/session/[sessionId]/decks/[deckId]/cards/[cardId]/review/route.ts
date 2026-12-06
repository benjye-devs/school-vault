import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { reviewIndependentCard } from '@/server/services/ai-study-hub';

const schema = z.object({
  result: z.enum(['didnt_know', 'almost', 'knew']),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string; deckId: string; cardId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId, deckId, cardId } = await context.params;
    const body = await parseBody(request, schema);
    const card = await reviewIndependentCard(actor, sessionId, deckId, cardId, body.result);
    return json({ ok: true, card });
  } catch (error) {
    return errorResponse(error);
  }
}
