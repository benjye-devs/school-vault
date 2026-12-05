import { requireActor } from '@/server/auth/guards';
import { errorResponse, json } from '@/server/http';
import { getProgress } from '@/server/services/study-workspace';

/** The learner's progress for one material. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const progress = await getProgress(actor, id);
    return json({ ok: true, progress });
  } catch (error) {
    return errorResponse(error);
  }
}
