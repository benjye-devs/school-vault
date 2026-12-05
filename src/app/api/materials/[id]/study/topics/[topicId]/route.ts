import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { setTopicProgress } from '@/server/services/study-workspace';

const schema = z.object({
  completed: z.boolean(),
});

/** Mark a topic studied (or un-studied). */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; topicId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, topicId } = await context.params;
    const body = await parseBody(request, schema);
    const topic = await setTopicProgress(actor, id, topicId, body.completed);
    return json({ ok: true, topic });
  } catch (error) {
    return errorResponse(error);
  }
}
