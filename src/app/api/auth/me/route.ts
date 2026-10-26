import { getActor } from '@/server/auth/session';
import { errorResponse, json } from '@/server/http';

export async function GET(): Promise<Response> {
  try {
    const actor = await getActor();
    if (!actor) {
      return json({ ok: true, user: null }, { status: 200 });
    }
    return json({
      ok: true,
      user: {
        id: actor.id,
        indexNumber: actor.indexNumber,
        displayName: actor.displayName,
        role: actor.role,
        registrationStatus: actor.registrationStatus,
        rejectionReason: actor.rejectionReason,
        mustChangePassword: actor.mustChangePassword,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
