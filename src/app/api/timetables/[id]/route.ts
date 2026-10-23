import { deleteTimetable, getTimetable } from '@/server/services/timetables';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const timetable = await getTimetable(actor, id);
    return json({ ok: true, timetable });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Remove a timetable and its stored file. Administrators only. */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    await deleteTimetable(actor, id);
    return json({ ok: true, message: 'The timetable has been deleted.' });
  } catch (error) {
    return errorResponse(error);
  }
}
