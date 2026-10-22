import { z } from 'zod';
import { redeemPasswordReset } from '@/server/services/auth';
import { clientIp, errorResponse, json, parseBody } from '@/server/http';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const schema = z.object({
  token: z.string().min(10, 'This reset link is not valid.'),
  newPassword: z.string().min(1, 'Enter a new password.'),
  confirmPassword: z.string().min(1, 'Confirm your new password.'),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const ip = clientIp(request);
    const limit = await rateLimit(
      `reset-redeem:${ip ?? 'unknown'}`,
      RATE_LIMITS.resetRedeem.limit,
      RATE_LIMITS.resetRedeem.windowSeconds,
    );
    if (!limit.allowed) {
      return json({ ok: false, error: 'Too many attempts. Please try again later.' }, { status: 429 });
    }

    const body = await parseBody(request, schema);
    if (body.newPassword !== body.confirmPassword) {
      return json({ ok: false, error: 'The two passwords do not match.' }, { status: 400 });
    }

    await redeemPasswordReset(body.token, body.newPassword);

    return json({ ok: true, message: 'Your password has been reset. You can sign in now.' });
  } catch (error) {
    return errorResponse(error);
  }
}
