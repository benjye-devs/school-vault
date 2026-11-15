import { z } from 'zod';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { submitAttendanceCode } from '@/server/services/attendance-codes';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const submitSchema = z.object({
  sessionId: z.string().uuid(),
  code: z.string().min(1).max(32),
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
    const result = await submitAttendanceCode(actor, body.sessionId, body.code);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
