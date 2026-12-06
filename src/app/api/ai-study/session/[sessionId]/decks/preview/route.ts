import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { enforceAiStudyLimit } from '@/server/study-guard';
import { previewIndependentFlashcards } from '@/server/services/ai-study-hub';

export const maxDuration = 60;

const schema = z.object({
  difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
  topicId: z.string().uuid().nullable().optional(),
  count: z.number().int().min(4).max(30).default(10),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId } = await context.params;
    const limited = await enforceAiStudyLimit(actor);
    if (limited) return limited;

    const body = await parseBody(request, schema);
    const cards = await previewIndependentFlashcards(actor, sessionId, {
      difficulty: body.difficulty,
      topicId: body.topicId ?? null,
      count: body.count,
    });
    return json({ ok: true, cards });
  } catch (error) {
    return errorResponse(error);
  }
}
