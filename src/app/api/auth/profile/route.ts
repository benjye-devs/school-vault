import { z } from 'zod';
import { updateOwnProfile } from '@/server/services/auth';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  displayName: z.string().min(1, 'Enter your full name.').max(120),
});

export async function PATCH(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, schema);
    const profile = await updateOwnProfile(actor, { displayName: body.displayName });

    return json({ ok: true, profile, message: 'Your name has been updated.' });
  } catch (error) {
    return errorResponse(error);
  }
}
