import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { enforceAiStudyLimit } from '@/server/study-guard';
import { previewFlashcards } from '@/server/services/study-workspace';

export const maxDuration = 60;

const schema = z.object({
  difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
  topicId: z.string().uuid().nullable().optional(),
  count: z.number().int().min(4).max(30).default(10),
  section: z.number().int().min(1).max(2_000).nullable().optional(),
});

/** Generate cards for preview. Nothing is saved until the learner confirms. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const limited = await enforceAiStudyLimit(actor);
    if (limited) return limited;

    const body = await parseBody(request, schema);
    const cards = await previewFlashcards(actor, id, {
      difficulty: body.difficulty,
      topicId: body.topicId ?? null,
      count: body.count,
      section: body.section ?? null,
    });
    return json({ ok: true, cards });
  } catch (error) {
    return errorResponse(error);
  }
}
