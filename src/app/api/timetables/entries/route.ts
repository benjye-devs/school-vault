import { requireActor } from '@/server/auth/guards';
import {
  addPublishedTimetableEntry,
} from '@/server/services/timetables';
import { errorResponse, json } from '@/server/http';

/** Add a class typed in by a class rep/admin; shown for everyone immediately. */
export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await request.json();
    const entry = await addPublishedTimetableEntry(actor, body);
    return json({ ok: true, entry }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
