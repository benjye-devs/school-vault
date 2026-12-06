import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { enforceAiStudyLimit } from '@/server/study-guard';
import { getOrCreateIndependentSession } from '@/server/services/ai-study-hub';

export const maxDuration = 60;

const flashcardsSchema = z.object({
  courseId: z.string().uuid('Choose a valid course.'),
  topic: z.string().trim().min(2, 'Topic must be at least 2 characters.').max(200, 'Topic must be 200 characters or fewer.'),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const limited = await enforceAiStudyLimit(actor);
    if (limited) return limited;

    const body = await parseBody(request, flashcardsSchema);
    const result = await getOrCreateIndependentSession(actor, body);
    return json({ ok: true, sessionId: result.sessionId });
  } catch (error) {
    return errorResponse(error);
  }
}