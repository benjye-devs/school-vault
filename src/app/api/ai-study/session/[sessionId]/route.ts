import { requireActor } from '@/server/auth/guards';
import { errorResponse, json } from '@/server/http';
import { getIndependentWorkspace } from '@/server/services/ai-study-hub';

export const maxDuration = 30;

export async function GET(
  _request: Request,
  context: { params: Promise<{ sessionId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { sessionId } = await context.params;
    const workspace = await getIndependentWorkspace(actor, sessionId);
    return json({ ok: true, workspace });
  } catch (error) {
    return errorResponse(error);
  }
}