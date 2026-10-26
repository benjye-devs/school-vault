import { z } from 'zod';
import { createAssignment, listAssignments } from '@/server/services/assignments';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const querySchema = z.object({
  courseId: z.string().optional(),
  status: z.enum(['draft', 'published', 'archived']).optional(),
  deadline: z.enum(['upcoming', 'past', 'all']).optional(),
  managed: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const parsed = querySchema.parse(Object.fromEntries(url.searchParams));
    const result = await listAssignments(actor, {
      courseId: parsed.courseId,
      status: parsed.status,
      deadline: parsed.deadline,
      managedOnly: parsed.managed === 'true',
      page: parsed.page,
      pageSize: parsed.pageSize,
    });
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}

const createSchema = z.object({
  courseId: z.string().min(1, 'Choose a course.'),
  title: z.string().min(1, 'Give the assignment a title.').max(200),
  instructions: z.string().min(1, 'Add the instructions students need.').max(10000),
  assignedOn: z.string().optional().nullable(),
  dueOn: z.string().min(1, 'Choose a deadline.'),
  publish: z.boolean().optional(),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, createSchema);
    const assignment = await createAssignment(actor, body);
    return json({ ok: true, assignment }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
