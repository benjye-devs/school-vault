import { requireActor } from '@/server/auth/guards';
import { errorResponse, json } from '@/server/http';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';
import { getIndependentStudyTopics } from '@/server/services/ai-study-hub';

export const maxDuration = 30;

export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();

    const limit = await rateLimit(
      `ai_study_continue:${actor.id}`,
      RATE_LIMITS.aiStudy.limit,
      RATE_LIMITS.aiStudy.windowSeconds,
    );
    if (!limit.allowed) {
      return json(
        {
          ok: false,
          error: 'Rate limit reached. Please wait a moment.',
        },
        { status: 429 },
      );
    }

    const topics = await getIndependentStudyTopics(actor);
    return json({ ok: true, topics });
  } catch (error) {
    return errorResponse(error);
  }
}