import { requireActor } from '@/server/auth/guards';
import {
  deletePublishedTimetableEntry,
  updatePublishedTimetableEntry,
} from '@/server/services/timetables';
import { errorResponse, json } from '@/server/http';

/** Edit a published timetable class (rep/admin only, enforced in the service). */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await params;
    const body = await request.json();
    const entry = await updatePublishedTimetableEntry(actor, id, body);
    return json({ ok: true, entry });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Remove a published timetable class for everyone (rep/admin only). */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await params;
    await deletePublishedTimetableEntry(actor, id);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
