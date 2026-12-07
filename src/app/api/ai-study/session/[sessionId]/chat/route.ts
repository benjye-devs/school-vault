import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { enforceAiStudyLimit } from '@/server/study-guard';
import {
  askIndependentStudyChat,
  listIndependentChatMessages,
} from '@/server/services/ai-study-hub';

export const maxDuration = 60;

const chatSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Please write a question.')
    .max(2_000, 'Question must be 2,000 characters or fewer.'),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ sessionId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId } = await context.params;
    const messages = await listIndependentChatMessages(actor, sessionId);
    return json({ ok: true, messages });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId } = await context.params;
    const limited = await enforceAiStudyLimit(actor);
    if (limited) return limited;

    const body = await parseBody(request, chatSchema);
    const result = await askIndependentStudyChat(actor, sessionId, body.question);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
