import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { enforceAiStudyLimit } from '@/server/study-guard';
import { askStudyChat, listChatMessages } from '@/server/services/study-workspace';

export const maxDuration = 60;

const schema = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Please write a question.')
    .max(2_000, 'Your question must be 2,000 characters or fewer.'),
  section: z.number().int().min(1).max(2_000).nullable().optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const messages = await listChatMessages(actor, id);
    return json({ ok: true, messages });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Ask a lecture-grounded question. */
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
    const result = await askStudyChat(actor, id, body.question, {
      section: body.section ?? null,
    });
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
