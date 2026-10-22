import { z } from 'zod';
import { adminSetTemporaryPassword } from '@/server/services/auth';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  password: z.string().min(1, 'Enter a temporary password.'),
});

/** Set a temporary password for an account. The user must change it on sign-in. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, schema);
    await adminSetTemporaryPassword(actor, id, body.password);
    return json({
      ok: true,
      message: 'Temporary password set. Share it with the user; they will be asked to change it.',
    });
  } catch (error) {
    return errorResponse(error);
  }
}
