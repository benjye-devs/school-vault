import { requireActor } from '@/server/auth/guards';
import { updatePersonalTimetableEntry, deletePersonalTimetableEntry } from '@/server/services/student-timetables';
import { errorResponse, json } from '@/server/http';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await params;
    const body = await request.json();
    const entry = await updatePersonalTimetableEntry(actor, id, body);
    return json({ ok: true, entry });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await params;
    await deletePersonalTimetableEntry(actor, id);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}