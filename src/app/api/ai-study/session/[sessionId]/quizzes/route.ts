import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { enforceAiStudyLimit } from '@/server/study-guard';
import {
  createIndependentQuizAttempt,
  listIndependentQuizAttempts,
} from '@/server/services/ai-study-hub';

export const maxDuration = 60;

const schema = z.object({
  difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
  count: z.number().int().min(3).max(20).default(5),
  types: z
    .array(z.enum(['mcq', 'true_false', 'short_answer']))
    .min(1, 'Choose at least one question type.')
    .max(3)
    .default(['mcq']),
  topicId: z.string().uuid().nullable().optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ sessionId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId } = await context.params;
    const attempts = await listIndependentQuizAttempts(actor, sessionId);
    return json({ ok: true, attempts });
  } catch (error) {
    return errorResponse(error);
  }
}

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
    const attempt = await createIndependentQuizAttempt(actor, sessionId, {
      difficulty: body.difficulty,
      count: body.count,
      types: body.types,
      topicId: body.topicId ?? null,
    });
    return json({ ok: true, attempt }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
