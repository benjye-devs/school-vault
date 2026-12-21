import { z } from 'zod';
import {
  deleteCourse,
  getCourse,
  setCourseArchived,
  updateCourse,
} from '@/server/services/catalog';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const course = await getCourse(actor, id);
    return json({ ok: true, course });
  } catch (error) {
    return errorResponse(error);
  }
}

const schema = z.object({
  courseName: z.string().min(1).max(200).optional(),
  courseCode: z.string().max(50).nullable().optional(),
  academicYear: z.string().min(1).max(20).optional(),
  semester: z.number().int().min(1).max(3).optional(),
  description: z.string().max(2000).nullable().optional(),
  lecturerName: z.string().max(200).nullable().optional(),
  programme: z.string().max(160).nullable().optional(),
  level: z.string().max(60).nullable().optional(),
  archived: z.boolean().optional(),
});

const deleteSchema = z.object({
  force: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);

    const { archived, ...fields } = body;
    let course = await updateCourse(actor, id, fields);
    if (archived !== undefined) {
      course = await setCourseArchived(actor, id, archived);
    }

    return json({ ok: true, course });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Deleting a course is reserved for administrators. */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;

    // The request may or may not carry a body; read it defensively so that a
    // bare DELETE from a script is treated as "do not force".
    let force = false;
    let raw = '';
    try {
      raw = await request.text();
    } catch {
      raw = '';
    }
    if (raw.trim().length > 0) {
      try {
        force = deleteSchema.parse(JSON.parse(raw)).force === true;
      } catch {
        force = false;
      }
    }

    await deleteCourse(actor, id, { force });
    return json({ ok: true, message: 'The course has been deleted.' });
  } catch (error) {
    return errorResponse(error);
  }
}
