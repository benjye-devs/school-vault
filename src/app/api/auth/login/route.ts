import { z } from 'zod';
import { login } from '@/server/services/auth';
import { clientIp, errorResponse, json, parseBody, userAgent } from '@/server/http';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';
import { SESSION_COOKIE_OPTIONS } from '@/server/auth/session';
import { env } from '@/lib/env';

const schema = z.object({
  indexNumber: z.string().min(1, 'Enter your index number.'),
  password: z.string().min(1, 'Enter your password.'),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const ip = clientIp(request);
    const body = await parseBody(request, schema);

    // Limit per account and per address, so one attacker cannot lock a whole
    // campus out and a single account cannot be brute-forced from many hosts.
    const perAccount = await rateLimit(
      `login:account:${body.indexNumber.trim().toUpperCase()}`,
      RATE_LIMITS.login.limit,
      RATE_LIMITS.login.windowSeconds,
    );
    const perAddress = await rateLimit(
      `login:ip:${ip ?? 'unknown'}`,
      RATE_LIMITS.loginIp.limit,
      RATE_LIMITS.loginIp.windowSeconds,
    );

    if (!perAccount.allowed || !perAddress.allowed) {
      return json(
        { ok: false, error: 'Too many sign-in attempts. Please wait a few minutes and try again.' },
        { status: 429 },
      );
    }

    const result = await login({
      indexNumber: body.indexNumber,
      password: body.password,
      ip,
      userAgent: userAgent(request),
    });

    const response = json({
      ok: true,
      user: {
        id: result.actor.id,
        indexNumber: result.actor.indexNumber,
        displayName: result.actor.displayName,
        role: result.actor.role,
        registrationStatus: result.actor.registrationStatus,
        mustChangePassword: result.actor.mustChangePassword,
      },
    });

    response.cookies.set(env.sessionCookieName, result.token, SESSION_COOKIE_OPTIONS);
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
