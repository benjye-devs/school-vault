import { z } from 'zod';
import { rejectTimetable } from '@/server/services/timetables';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  feedback: z.string().min(1, 'Please give a reason so the uploader knows what to change.').max(1000),
});

/** Reject a timetable proposal, with feedback. Administrators only. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);
    const timetable = await rejectTimetable(actor, id, body.feedback);
    return json({ ok: true, timetable });
  } catch (error) {
    return errorResponse(error);
  }
}
