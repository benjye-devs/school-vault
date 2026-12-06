import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { setIndependentTopicProgress } from '@/server/services/ai-study-hub';

const schema = z.object({
  completed: z.boolean(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ sessionId: string; topicId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId, topicId } = await context.params;
    const body = await parseBody(request, schema);
    const topic = await setIndependentTopicProgress(actor, sessionId, topicId, body.completed);
    return json({ ok: true, topic });
  } catch (error) {
    return errorResponse(error);
  }
}
