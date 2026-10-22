import { z } from 'zod';
import { assignCourseRepresentative, listCourseRepresentatives } from '@/server/services/admin';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    const representatives = await listCourseRepresentatives(actor);
    return json({ ok: true, representatives });
  } catch (error) {
    return errorResponse(error);
  }
}

const schema = z.object({
  profileId: z.string().min(1, 'Choose a student.'),
  courseIds: z.array(z.string().min(1)).min(1, 'Choose at least one course.'),
});

/** Appoint a student as course representative for one or more courses. */
export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, schema);
    await assignCourseRepresentative(actor, body.profileId, body.courseIds);
    return json({ ok: true, message: 'The course representative has been appointed.' }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
