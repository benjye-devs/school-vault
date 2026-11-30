import { z } from 'zod';
import { reviewRegistration } from '@/server/services/admin';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  decision: z.enum(['approved', 'rejected']),
  reason: z.string().max(500).optional().nullable(),
  courseIds: z.array(z.string().uuid()).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);
    const registration = await reviewRegistration(
      actor,
      id,
      body.decision,
      body.reason ?? null,
      body.courseIds,
    );
    return json({
      ok: true,
      message:
        body.decision === 'approved'
          ? 'The registration has been approved.'
          : 'The registration has been rejected.',
      registration,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
