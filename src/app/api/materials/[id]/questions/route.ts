import { z } from 'zod';
import { askQuestion, listMaterialQuestions } from '@/server/services/material-questions';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const askSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Please write your question.')
    .max(2000, 'The question must be 2,000 characters or fewer.'),
});

/** Read the questions attached to one material. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const questions = await listMaterialQuestions(actor, id);
    return json({ ok: true, questions });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Ask a question on an approved material. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;

    const limit = await rateLimit(
      `question:${actor.id}`,
      RATE_LIMITS.question.limit,
      RATE_LIMITS.question.windowSeconds,
    );
    if (!limit.allowed) {
      return json(
        { ok: false, error: 'Question limit reached. Please try again later.' },
        { status: 429 },
      );
    }

    const body = await parseBody(request, askSchema);
    const question = await askQuestion(actor, id, body.body);
    return json({ ok: true, question }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
