import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { deleteCard, updateCard } from '@/server/services/study-workspace';

const schema = z
  .object({
    front: z.string().trim().min(1).max(500).optional(),
    back: z.string().trim().min(1).max(2_000).optional(),
    example: z.string().trim().max(1_000).nullable().optional(),
  })
  .refine((value) => value.front !== undefined || value.back !== undefined || value.example !== undefined, {
    message: 'There is nothing to update.',
  });

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; deckId: string; cardId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, deckId, cardId } = await context.params;
    const body = await parseBody(request, schema);
    const card = await updateCard(actor, id, deckId, cardId, body);
    return json({ ok: true, card });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; deckId: string; cardId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, deckId, cardId } = await context.params;
    await deleteCard(actor, id, deckId, cardId);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
