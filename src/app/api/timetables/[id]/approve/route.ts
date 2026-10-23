import { approveTimetable } from '@/server/services/timetables';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

/** Approve a representative's proposed replacement. Administrators only. */
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const timetable = await approveTimetable(actor, id);
    return json({ ok: true, timetable });
  } catch (error) {
    return errorResponse(error);
  }
}
