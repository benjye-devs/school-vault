import { z } from 'zod';
import { setAccountStatus, setProfileRole } from '@/server/services/admin';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  accountStatus: z.enum(['active', 'suspended', 'disabled']).optional(),
  role: z.enum(['student', 'course_rep']).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);

    if (body.role !== undefined) {
      await setProfileRole(actor, id, body.role);
    }
    if (body.accountStatus !== undefined) {
      await setAccountStatus(actor, id, body.accountStatus);
    }

    return json({ ok: true, message: 'The account has been updated.' });
  } catch (error) {
    return errorResponse(error);
  }
}
