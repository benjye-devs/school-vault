import { z } from 'zod';
import { finaliseTimetableDirectUpload } from '@/server/services/timetables';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const schema = z.object({
  timetableId: z.uuid(),
  academicYear: z.string().min(1, 'Please choose an academic year.').max(20),
  semester: z.number().int().min(1).max(3),
  title: z.string().min(1, 'Please give the timetable a title.').max(300),
  description: z.string().max(5000).nullable().optional(),
  filename: z.string().min(1).max(255),
  size: z.number().int().positive(),
  type: z.string().max(200).nullable().optional(),
});

/**
 * Record a timetable whose bytes were uploaded directly to private storage.
 * The storage object must exist with the expected size and a matching
 * signature before the timetable row is created.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const limit = await rateLimit(
      `timetable-upload:${actor.id}`,
      RATE_LIMITS.upload.limit,
      RATE_LIMITS.upload.windowSeconds,
    );
    if (!limit.allowed) {
      return json(
        { ok: false, error: 'Upload limit reached. Please try again later.' },
        { status: 429 },
      );
    }

    const body = await parseBody(request, schema);
    const timetable = await finaliseTimetableDirectUpload(actor, {
      timetableId: body.timetableId,
      academicYear: body.academicYear,
      semester: body.semester,
      title: body.title,
      description: body.description,
      filename: body.filename,
      declaredType: body.type ?? null,
      size: body.size,
    });

    return json({ ok: true, timetable }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
