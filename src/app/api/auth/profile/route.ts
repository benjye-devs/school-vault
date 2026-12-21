import { z } from 'zod';
import { updateOwnProfile } from '@/server/services/auth';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const schema = z.object({
  displayName: z.string().min(1, 'Enter your full name.').max(120),
  // Optional so an account without an address can still update its name.
  email: z.string().trim().max(254).optional().nullable(),
  phone: z.string().trim().max(60).optional().nullable(),
});

export async function PATCH(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, schema);
    const profile = await updateOwnProfile(actor, {
      displayName: body.displayName,
      email: body.email,
      phone: body.phone,
    });

    return json({ ok: true, profile, message: 'Your profile has been updated.' });
  } catch (error) {
    return errorResponse(error);
  }
}
