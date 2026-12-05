import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { reviewCard } from '@/server/services/study-workspace';

const schema = z.object({
  result: z.enum(['didnt_know', 'almost', 'knew']),
});

/** Record one revision and reschedule the card. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; deckId: string; cardId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, deckId, cardId } = await context.params;
    const body = await parseBody(request, schema);
    const result = await reviewCard(actor, id, deckId, cardId, body.result);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
