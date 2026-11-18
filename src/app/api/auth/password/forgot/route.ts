import { z } from 'zod';
import {
  ADMIN_PASSWORD_RESET_REQUEST_MESSAGE,
  PASSWORD_RESET_DELIVERY_FAILED_MESSAGE,
  PASSWORD_RESET_EMAIL_MISSING_MESSAGE,
  PASSWORD_RESET_EMAIL_SENT_MESSAGE,
  requestEmailPasswordReset,
  requestPasswordReset,
} from '@/server/services/auth';
import { clientIp, errorResponse, json, parseBody } from '@/server/http';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const schema = z.object({
  // Deliberately no e-mail field: the address is only ever read from the
  // account matched by this index number.
  indexNumber: z.string().trim().min(1, 'Enter your index number.').max(64),
  // The sign-in form always uses the e-mailed link. `admin` is retained for the
  // existing administrator-assisted workflow and its integrations.
  mode: z.enum(['email', 'admin']).default('email'),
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
    if (body.mode === 'admin') {
      await requestPasswordReset(body.indexNumber, body.reason ?? null, ip);
      return json({
        ok: true,
        status: 'admin_requested',
        message: ADMIN_PASSWORD_RESET_REQUEST_MESSAGE,
      });
    }

    const result = await requestEmailPasswordReset(body.indexNumber, ip);
    const message =
      result.status === 'sent'
        ? PASSWORD_RESET_EMAIL_SENT_MESSAGE
        : result.status === 'no_email'
          ? PASSWORD_RESET_EMAIL_MISSING_MESSAGE
          : PASSWORD_RESET_DELIVERY_FAILED_MESSAGE;

    return json({ ok: true, status: result.status, message });
  } catch (error) {
    return errorResponse(error);
  }
}
