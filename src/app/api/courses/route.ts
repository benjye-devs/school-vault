import { z } from 'zod';
import { createCourse, listCourses } from '@/server/services/catalog';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    const courses = await listCourses(actor);
    return json({ ok: true, courses });
  } catch (error) {
    return errorResponse(error);
  }
}

const schema = z.object({
  courseName: z.string().min(1, 'Give the course a name.').max(200),
  courseCode: z.string().max(50).optional().nullable(),
  academicYear: z.string().min(1, 'Choose an academic year.').max(20),
  semester: z.number().int().min(1).max(3),
  description: z.string().max(2000).optional().nullable(),
  lecturerName: z.string().max(200).optional().nullable(),
  programme: z.string().max(160).optional().nullable(),
  level: z.string().max(60).optional().nullable(),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, schema);
    const course = await createCourse(actor, body);
    return json({ ok: true, course }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
