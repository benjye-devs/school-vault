import { NextResponse } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { extractPersonalTimetable } from '@/server/services/student-timetables';
import { errorResponse, json } from '@/server/http';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const limit = await rateLimit(`my-timetable-extract:${actor.id}`, RATE_LIMITS.upload.limit, RATE_LIMITS.upload.windowSeconds);
    if (!limit.allowed) {
      return json({ ok: false, error: 'Upload limit reached. Please try again later.' }, { status: 429 });
    }

    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return json({ ok: false, error: 'Please choose a timetable file.' }, { status: 400 });
    }

    const result = await extractPersonalTimetable(actor, file);
    return json({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}