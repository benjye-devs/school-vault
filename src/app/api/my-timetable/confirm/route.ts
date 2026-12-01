import { requireActor } from '@/server/auth/guards';
import { confirmPersonalTimetable } from '@/server/services/student-timetables';
import { errorResponse, json } from '@/server/http';

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await request.json();
    const uploadId = String(body?.uploadId ?? '');
    const entries = Array.isArray(body?.entries) ? body.entries : [];
    const saved = await confirmPersonalTimetable(actor, uploadId, entries);
    return json({ ok: true, entries: saved });
  } catch (error) {
    return errorResponse(error);
  }
}