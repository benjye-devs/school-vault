import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { enforceAiStudyLimit } from '@/server/study-guard';
import { createDeck, listDecks } from '@/server/services/study-workspace';

export const maxDuration = 60;

const card = z.object({
  front: z.string().trim().min(1).max(500),
  back: z.string().trim().min(1).max(2_000),
  example: z.string().trim().max(1_000).nullable().optional(),
  sourceRef: z.string().trim().max(120).nullable().optional(),
});

const schema = z.object({
  name: z.string().trim().min(1, 'Give the deck a name.').max(120),
  difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
  topicId: z.string().uuid().nullable().optional(),
  count: z.number().int().min(4).max(30).default(10),
  section: z.number().int().min(1).max(2_000).nullable().optional(),
  /** When present the previewed cards are saved exactly as shown. */
  cards: z.array(card).min(1).max(50).optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const decks = await listDecks(actor, id);
    return json({ ok: true, decks });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Generate (or save) a named flashcard deck. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;

    // Saving a previewed deck is a database write, not a new AI request.
    const raw = await request.clone().json().catch(() => ({}));
    if (!(raw && typeof raw === 'object' && 'cards' in raw && Array.isArray((raw as { cards?: unknown }).cards))) {
      const limited = await enforceAiStudyLimit(actor);
      if (limited) return limited;
    }

    const body = await parseBody(request, schema);
    const deck = await createDeck(actor, id, {
      name: body.name,
      difficulty: body.difficulty,
      topicId: body.topicId ?? null,
      count: body.count,
      section: body.section ?? null,
      cards: body.cards,
    });
    return json({ ok: true, deck }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
