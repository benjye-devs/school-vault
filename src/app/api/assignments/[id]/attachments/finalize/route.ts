import { z } from 'zod';
import { finaliseAttachmentDirectUpload } from '@/server/services/assignments';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const schema = z.object({
  attachmentId: z.uuid(),
  filename: z.string().min(1).max(255),
  size: z.number().int().positive(),
  type: z.string().max(200).nullable().optional(),
});

/**
 * Record an assignment attachment whose bytes were uploaded directly to
 * private storage.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;

    const limit = await rateLimit(
      `upload:${actor.id}`,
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
    const attachment = await finaliseAttachmentDirectUpload(actor, id, {
      attachmentId: body.attachmentId,
      filename: body.filename,
      declaredType: body.type ?? null,
      size: body.size,
    });

    return json({ ok: true, attachment }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
