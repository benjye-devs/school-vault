import { requireActor } from '@/server/auth/guards';
import { errorResponse, json } from '@/server/http';
import { getStudyWorkspace } from '@/server/services/study-workspace';

/** Load (or lazily create) the learner's study workspace for a material. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const workspace = await getStudyWorkspace(actor, id);
    return json({ ok: true, workspace });
  } catch (error) {
    return errorResponse(error);
  }
}
