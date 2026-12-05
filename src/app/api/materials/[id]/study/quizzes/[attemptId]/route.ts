import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { getQuizAttempt, submitQuizAttempt } from '@/server/services/study-workspace';

const answer = z.object({
  index: z.number().int().min(0).max(10).optional(),
  text: z.string().trim().max(2_000).optional(),
});

const schema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().uuid(),
        answer,
      }),
    )
    .max(30),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; attemptId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, attemptId } = await context.params;
    const attempt = await getQuizAttempt(actor, id, attemptId);
    return json({ ok: true, attempt });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Score the submitted answers and reveal the explanations. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; attemptId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, attemptId } = await context.params;
    const body = await parseBody(request, schema);
    const attempt = await submitQuizAttempt(actor, id, attemptId, body.answers);
    return json({ ok: true, attempt });
  } catch (error) {
    return errorResponse(error);
  }
}
