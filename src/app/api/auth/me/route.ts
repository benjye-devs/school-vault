import { getActor } from '@/server/auth/session';
import { errorResponse, json } from '@/server/http';
import { attachCorrelationId, requestCorrelationId } from '@/server/logging';

export async function GET(): Promise<Response> {
  const correlationId = await requestCorrelationId();

  try {
    const actor = await getActor();
    if (!actor) {
      return attachCorrelationId(json({ ok: true, user: null }, { status: 200 }), correlationId);
    }
    return attachCorrelationId(
      json({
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
      }),
      correlationId,
    );
  } catch (error) {
    return errorResponse(error, correlationId);
  }
}
