import { z } from 'zod';
import { listMaterials, uploadMaterial } from '@/server/services/materials';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { clientIp, userAgent } from '@/server/http';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';
import { env } from '@/lib/env';

const querySchema = z.object({
  q: z.string().optional(),
  courseId: z.string().optional(),
  topic: z.string().optional(),
  semester: z.coerce.number().int().min(1).max(3).optional(),
  academicYear: z.string().optional(),
  fileType: z.string().optional(),
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  uploadedBy: z.string().optional(),
  bookmarked: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(50).optional(),
});

/** Search and browse materials. Results only ever contain what the caller may see. */
export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const parsed = querySchema.parse(Object.fromEntries(url.searchParams.entries()));
    const page = await listMaterials(actor, parsed);
    return json({ ok: true, ...page });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Upload a learning material.
 *
 * Only administrators and course representatives assigned to the target course
 * may use this endpoint. The check happens on the server; hiding the upload
 * button in the interface is not a security control.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();

    const ip = clientIp(request);
    const limit = await rateLimit(
      `upload:${actor.id}`,
      RATE_LIMITS.upload.limit,
      RATE_LIMITS.upload.windowSeconds,
    );
    if (!limit.allowed) {
      return json({ ok: false, error: 'Upload limit reached. Please try again later.' }, { status: 429 });
    }

    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return json({ ok: false, error: 'Please choose a file to upload.' }, { status: 400 });
    }

    const field = (name: string): string => {
      const value = form.get(name);
      return typeof value === 'string' ? value : '';
    };

    const semester = Number.parseInt(field('semester'), 10);
    const academicYear = field('academicYear').trim();
    const courseId = field('courseId').trim();
    const title = field('title').trim();

    if (!courseId) {
      return json({ ok: false, error: 'Please choose a course.' }, { status: 400 });
    }
    if (!title) {
      return json({ ok: false, error: 'Please give the material a title.' }, { status: 400 });
    }
    if (!academicYear) {
      return json({ ok: false, error: 'Please choose an academic year.' }, { status: 400 });
    }
    if (!Number.isInteger(semester) || semester < 1 || semester > 3) {
      return json({ ok: false, error: 'Please choose a semester.' }, { status: 400 });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.byteLength > env.maxUploadBytes) {
      return json(
        {
          ok: false,
          error: `That file is too large. The maximum upload size is ${Math.floor(env.maxUploadBytes / (1024 * 1024))} MB.`,
        },
        { status: 400 },
      );
    }

    const material = await uploadMaterial(actor, {
      courseId,
      title,
      topic: field('topic') || null,
      description: field('description') || null,
      lecturerName: field('lecturerName') || null,
      academicYear,
      semester,
      file: {
        filename: file.name,
        declaredType: file.type || null,
        size: bytes.byteLength,
        bytes,
      },
    });

    return json({ ok: true, material }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
