import { z } from 'zod';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { submitQRAttendance } from '@/server/services/attendance';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const locationSchema = z.object({
  latitude: z.number().finite(),
  longitude: z.number().finite(),
  accuracyMeters: z.number().finite(),
});

const submitSchema = z.object({
  qrToken: z.string().min(1).max(128),
  location: locationSchema,
});

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, submitSchema);
    const limit = await rateLimit(
      `attendance-qr-check-in:${actor.id}`,
      RATE_LIMITS.attendanceCheckIn.limit,
      RATE_LIMITS.attendanceCheckIn.windowSeconds,
    );
    if (!limit.allowed) {
      return json(
        { ok: false, error: 'Too many check-in attempts. Please try again later.' },
        { status: 429 },
      );
    }
    const result = await submitQRAttendance(actor, body.qrToken, body.location);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
