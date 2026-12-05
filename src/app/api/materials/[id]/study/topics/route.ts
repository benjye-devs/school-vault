import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { enforceAiStudyLimit } from '@/server/study-guard';
import { refreshTopicMap } from '@/server/services/study-workspace';

export const maxDuration = 60;

const schema = z.object({
  refresh: z.boolean().optional().default(false),
});

/** Extract the main topics and subtopics of a lecture. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const limited = await enforceAiStudyLimit(actor);
    if (limited) return limited;

    const body = await parseBody(request, schema);
    const result = await refreshTopicMap(actor, id, { refresh: body.refresh });
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
