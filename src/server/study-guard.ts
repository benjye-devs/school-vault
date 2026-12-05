/**
 * Shared guard for the AI Learning System routes.
 *
 * AI-backed actions share one per-account bucket so a learner cannot combine
 * topic generation, explanations, decks, quizzes and chat into an unbounded
 * Gemini bill. Database-only actions (renaming a deck, reviewing a card) do not
 * consume the AI allowance.
 */
import type { Actor } from '@/lib/types';
import { json } from '@/server/http';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

export async function enforceAiStudyLimit(actor: Actor): Promise<Response | null> {
  const limit = await rateLimit(
    `ai_study:${actor.id}`,
    RATE_LIMITS.aiStudy.limit,
    RATE_LIMITS.aiStudy.windowSeconds,
  );

  if (limit.allowed) return null;

  return json(
    {
      ok: false,
      error:
        'AI Study Assistant limit reached. Please wait a little before trying again.',
      retryAfterSeconds: limit.retryAfterSeconds,
    },
    { status: 429 },
  );
}
