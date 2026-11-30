import { z } from 'zod';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { submitAttendanceCode } from '@/server/services/attendance-codes';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const locationSchema = z.object({
  latitude: z.number().finite(),
  longitude: z.number().finite(),
  accuracyMeters: z.number().finite(),
});

const submitSchema = z.object({
  sessionId: z.string().uuid(),
  code: z.string().min(1).max(32),
  // Coordinates are accepted only as evidence. The server recomputes distance
  // from the official session location; distance/status/radius are never read.
  location: locationSchema.optional().nullable(),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, submitSchema);
    const limit = await rateLimit(
      `attendance-check-in:${actor.id}`,
      RATE_LIMITS.attendanceCheckIn.limit,
      RATE_LIMITS.attendanceCheckIn.windowSeconds,
    );
    if (!limit.allowed) {
      return json(
        { ok: false, error: 'Too many check-in attempts. Please try again later.' },
        { status: 429 },
      );
    }
    const result = await submitAttendanceCode(actor, body.sessionId, body.code, body.location);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
