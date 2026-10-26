import { z } from 'zod';
import { finaliseDirectUpload } from '@/server/services/materials';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const schema = z.object({
  materialId: z.uuid(),
  courseId: z.string().min(1, 'Choose a course.'),
  title: z.string().min(1, 'Please give the material a title.').max(300),
  topic: z.string().max(300).nullable().optional(),
  description: z.string().max(5000).nullable().optional(),
  lecturerName: z.string().max(200).nullable().optional(),
  academicYear: z.string().min(1, 'Please choose an academic year.').max(20),
  semester: z.number().int().min(1).max(3),
  filename: z.string().min(1).max(255),
  size: z.number().int().positive(),
  type: z.string().max(200).nullable().optional(),
});

/**
 * Record a material whose bytes were uploaded directly to private storage.
 * The storage object must exist with the expected size and a matching
 * signature before the pending material row is created.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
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
    const material = await finaliseDirectUpload(actor, {
      materialId: body.materialId,
      courseId: body.courseId.trim(),
      title: body.title,
      topic: body.topic,
      description: body.description,
      lecturerName: body.lecturerName,
      academicYear: body.academicYear,
      semester: body.semester,
      filename: body.filename,
      declaredType: body.type ?? null,
      size: body.size,
    });

    return json({ ok: true, material }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
