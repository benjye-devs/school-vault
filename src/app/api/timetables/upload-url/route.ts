import { z } from 'zod';
import { prepareTimetableDirectUpload } from '@/server/services/timetables';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const schema = z.object({
  filename: z.string().min(1).max(255),
  size: z.number().int().positive(),
  type: z.string().max(200).nullable().optional(),
});

/**
 * Issue a short-lived signed URL so a large timetable can go straight from the
 * browser to private storage, bypassing the hosting provider's body limit.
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
    const prepared = await prepareTimetableDirectUpload(actor, {
      filename: body.filename,
      declaredType: body.type ?? null,
      size: body.size,
    });

    if (!prepared.direct) {
      return json({ ok: true, direct: false });
    }

    return json({
      ok: true,
      direct: true,
      timetableId: prepared.timetableId,
      signedUrl: prepared.signedUrl,
      contentType: prepared.contentType,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
