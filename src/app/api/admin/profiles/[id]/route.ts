import { z } from 'zod';
import {
  changeProfileIndexNumber,
  deleteProfile,
  setAccountStatus,
  setProfileRole,
} from '@/server/services/admin';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  accountStatus: z.enum(['active', 'suspended', 'disabled']).optional(),
  role: z.enum(['student', 'course_rep']).optional(),
  indexNumber: z.string().trim().min(2).max(32).optional(),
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
    if (body.indexNumber !== undefined) {
      await changeProfileIndexNumber(actor, id, body.indexNumber);
    }

    return json({ ok: true, message: 'The account has been updated.' });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    await deleteProfile(actor, id);
    return json({ ok: true, message: 'The account has been deleted.' });
  } catch (error) {
    return errorResponse(error);
  }
}
