import { z } from 'zod';
import {
  enrollStudent,
  listCourseEnrollments,
  listEnrollmentCandidates,
} from '@/server/services/course-enrollments';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const uuidSchema = z.string().uuid();
const enrollmentSchema = z.object({
  courseId: uuidSchema,
  studentId: uuidSchema,
  enrolledOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const courseId = uuidSchema.parse(url.searchParams.get('courseId'));
    const search = z.string().max(100).parse(url.searchParams.get('q') ?? '');
    const [enrollments, candidates] = await Promise.all([
      listCourseEnrollments(actor, courseId),
      listEnrollmentCandidates(actor, courseId, search),
    ]);
    return json({ ok: true, enrollments, candidates });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, enrollmentSchema);
    await enrollStudent(actor, body.courseId, body.studentId, body.enrolledOn);
    return json({ ok: true }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
