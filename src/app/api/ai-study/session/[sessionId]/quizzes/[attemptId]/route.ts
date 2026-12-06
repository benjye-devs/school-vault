import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import {
  getIndependentQuizAttempt,
  submitIndependentQuizAttempt,
} from '@/server/services/ai-study-hub';

const schema = z.object({
  answers: z.array(
    z.object({
      questionId: z.string().uuid(),
      answer: z.object({
        index: z.number().int().min(0).max(10).optional(),
        text: z.string().max(1_000).optional(),
      }),
    }),
  ),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ sessionId: string; attemptId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId, attemptId } = await context.params;
    const attempt = await getIndependentQuizAttempt(actor, sessionId, attemptId);
    return json({ ok: true, attempt });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string; attemptId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId, attemptId } = await context.params;
    const body = await parseBody(request, schema);
    const attempt = await submitIndependentQuizAttempt(actor, sessionId, attemptId, body.answers);
    return json({ ok: true, attempt });
  } catch (error) {
    return errorResponse(error);
  }
}
