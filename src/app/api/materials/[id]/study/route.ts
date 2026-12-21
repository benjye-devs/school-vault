import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';
import { studyMaterial } from '@/server/services/material-study';

export const maxDuration = 60;

const studyRequestSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('summary') }),
  z.object({ mode: z.literal('quiz') }),
  z.object({ mode: z.literal('flashcards') }),
  z.object({
    mode: z.literal('ask'),
    question: z
      .string()
      .trim()
      .min(1, 'Please write a question for the AI Study Assistant.')
      .max(2000, 'Your question must be 2,000 characters or fewer.'),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          content: z.string().trim().min(1).max(4000),
        }),
      )
      .max(20)
      .optional(),
  }),
]);

/** Run an AI Study Assistant action on an authorised material. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;

    const limit = await rateLimit(
      `ai_study:${actor.id}`,
      RATE_LIMITS.aiStudy.limit,
      RATE_LIMITS.aiStudy.windowSeconds,
    );
    if (!limit.allowed) {
      return json(
        {
          ok: false,
          error: 'AI Study Assistant limit reached. Please wait a little before trying again.',
        },
        { status: 429 },
      );
    }

    const body = await parseBody(request, studyRequestSchema);
    const result = await studyMaterial(actor, id, body);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
