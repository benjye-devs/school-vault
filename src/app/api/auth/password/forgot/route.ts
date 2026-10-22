import { z } from 'zod';
import { requestPasswordReset } from '@/server/services/auth';
import { clientIp, errorResponse, json, parseBody } from '@/server/http';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const schema = z.object({
  indexNumber: z.string().min(1, 'Enter your index number.'),
  reason: z.string().max(500).optional().nullable(),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const ip = clientIp(request);
    const limit = await rateLimit(
      `reset-request:${ip ?? 'unknown'}`,
      RATE_LIMITS.resetRequest.limit,
      RATE_LIMITS.resetRequest.windowSeconds,
    );
    if (!limit.allowed) {
      return json(
        { ok: false, error: 'Too many requests. Please try again later.' },
        { status: 429 },
      );
    }

    const body = await parseBody(request, schema);
    await requestPasswordReset(body.indexNumber, body.reason ?? null, ip);

    // The same answer is returned whether or not the account exists.
    return json({
      ok: true,
      message:
        'If that index number has an account, a password reset request has been sent to your administrator.',
    });
  } catch (error) {
    return errorResponse(error);
  }
}
