import { z } from 'zod';
import { changeOwnPassword } from '@/server/services/auth';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { readSessionToken } from '@/server/auth/session';

const schema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.'),
  newPassword: z.string().min(1, 'Enter a new password.'),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, schema);
    const token = await readSessionToken();

    await changeOwnPassword(actor, body.currentPassword, body.newPassword, token ?? undefined);

    return json({ ok: true, message: 'Your password has been changed.' });
  } catch (error) {
    return errorResponse(error);
  }
}
