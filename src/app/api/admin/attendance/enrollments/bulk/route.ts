import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { bulkEnrollAllStudents } from '@/server/services/course-enrollments';
import { errorResponse, json, parseBody } from '@/server/http';

const schema = z.object({
  courseIds: z.array(z.string().uuid()).min(1),
  enrolledOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, schema);
    const result = await bulkEnrollAllStudents(actor, body.courseIds, body.enrolledOn);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}