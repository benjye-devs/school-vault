import { z } from 'zod';
import { answerQuestion } from '@/server/services/material-questions';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const answerSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Please write an answer.')
    .max(4000, 'The answer must be 4,000 characters or fewer.'),
});

/** Answer a question. Representatives for the course and administrators only. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;

    const limit = await rateLimit(
      `answer:${actor.id}`,
      RATE_LIMITS.answer.limit,
      RATE_LIMITS.answer.windowSeconds,
    );
    if (!limit.allowed) {
      return json(
        { ok: false, error: 'Answer limit reached. Please try again later.' },
        { status: 429 },
      );
    }

    const body = await parseBody(request, answerSchema);
    const answer = await answerQuestion(actor, id, body.body);
    return json({ ok: true, answer }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
