import { requireActor } from '@/server/auth/guards';
import { addPersonalTimetableEntry } from '@/server/services/student-timetables';
import { errorResponse, json } from '@/server/http';

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await request.json();
    const entry = await addPersonalTimetableEntry(actor, body);
    return json({ ok: true, entry }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}