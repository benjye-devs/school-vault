import { listTimetables, uploadTimetable } from '@/server/services/timetables';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';
import { env } from '@/lib/env';

/** The current timetable, replacement history and any proposals the caller may see. */
export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    const board = await listTimetables(actor);
    return json({ ok: true, ...board });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Upload a timetable document.
 *
 * Administrators publish immediately and replace the active timetable. Course
 * representatives create a proposal that waits for administrator approval.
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

    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return json({ ok: false, error: 'Please choose a timetable file.' }, { status: 400 });
    }

    const field = (name: string): string => {
      const value = form.get(name);
      return typeof value === 'string' ? value : '';
    };

    const semester = Number.parseInt(field('semester'), 10);
    const academicYear = field('academicYear').trim();
    const title = field('title').trim();

    if (!academicYear) {
      return json({ ok: false, error: 'Please choose an academic year.' }, { status: 400 });
    }
    if (!Number.isInteger(semester) || semester < 1 || semester > 3) {
      return json({ ok: false, error: 'Please choose a semester.' }, { status: 400 });
    }
    if (!title) {
      return json({ ok: false, error: 'Please give the timetable a title.' }, { status: 400 });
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

    const timetable = await uploadTimetable(actor, {
      academicYear,
      semester,
      title,
      description: field('description') || null,
      file: {
        filename: file.name,
        declaredType: file.type || null,
        size: bytes.byteLength,
        bytes,
      },
    });

    return json({ ok: true, timetable }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
