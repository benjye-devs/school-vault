import { z } from 'zod';
import { withdrawStudentEnrollment } from '@/server/services/course-enrollments';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function DELETE(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    await withdrawStudentEnrollment(actor, z.string().uuid().parse(id));
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
