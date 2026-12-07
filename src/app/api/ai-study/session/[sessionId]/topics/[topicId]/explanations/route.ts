import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { enforceAiStudyLimit } from '@/server/study-guard';
import { saveIndependentExplanation } from '@/server/services/ai-study-hub';

export const maxDuration = 60;

const kinds = ['overview', 'simpler', 'example', 'steps', 'define', 'why', 'summary'] as const;

const schema = z.object({
  kind: z.enum(kinds).default('overview'),
  refresh: z.boolean().optional().default(false),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string; topicId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId, topicId } = await context.params;
    const limited = await enforceAiStudyLimit(actor);
    if (limited) return limited;

    const body = await parseBody(request, schema);
    const result = await saveIndependentExplanation(actor, sessionId, topicId, body.kind, {
      refresh: body.refresh,
    });
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
