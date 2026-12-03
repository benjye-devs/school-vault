import { z, ZodError } from 'zod';
import { login } from '@/server/services/auth';
import { clientIp, errorResponse, json, parseBody, userAgent } from '@/server/http';
import { RATE_LIMITS, rateLimitMany } from '@/server/rate-limit';
import { SESSION_COOKIE_OPTIONS } from '@/server/auth/session';
import { isAppError, serviceUnavailable } from '@/server/errors';
import {
  attachCorrelationId,
  logAuth,
  maskIndexNumber,
  requestCorrelationId,
  safeErrorSummary,
} from '@/server/logging';
import { env } from '@/lib/env';

const schema = z.object({
  indexNumber: z.string().min(1, 'Enter your index number.'),
  password: z.string().min(1, 'Enter your password.'),
});

export async function POST(request: Request): Promise<Response> {
  const correlationId = await requestCorrelationId();

  try {
    const ip = clientIp(request);
    const body = await parseBody(request, schema);
    const maskedIndex = maskIndexNumber(body.indexNumber);

    // Limit per account and per address, so one attacker cannot lock a whole
    // campus out and a single account cannot be brute-forced from many hosts.
    // Both counters are checked in one transaction: on Supabase's small
    // session pool, two separate transactions doubled the chance of hitting
    // EMAXCONNSESSION before the password was even verified.
    const [perAccount, perAddress] = await rateLimitMany([
      {
        key: `login:account:${body.indexNumber.trim().toUpperCase()}`,
        limit: RATE_LIMITS.login.limit,
        windowSeconds: RATE_LIMITS.login.windowSeconds,
      },
      {
        key: `login:ip:${ip ?? 'unknown'}`,
        limit: RATE_LIMITS.loginIp.limit,
        windowSeconds: RATE_LIMITS.loginIp.windowSeconds,
      },
    ]);

    if (!perAccount.allowed || !perAddress.allowed) {
      logAuth('login_rate_limited', {
        correlationId,
        indexNumber: maskedIndex,
        scope: !perAccount.allowed ? 'account' : 'address',
      });
      return attachCorrelationId(
        json(
          { ok: false, error: 'Too many sign-in attempts. Please wait a few minutes and try again.' },
          { status: 429 },
        ),
        correlationId,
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
    logAuth('login_cookie_issued', { correlationId, indexNumber: maskedIndex });
    return attachCorrelationId(response, correlationId);
  } catch (error) {
    if (!isAppError(error) && !(error instanceof ZodError)) {
      logAuth('login_infrastructure_error', {
        correlationId,
        ...safeErrorSummary(error),
      });
      return errorResponse(
        serviceUnavailable('Sign-in is temporarily unavailable. Please try again.'),
        correlationId,
      );
    }
    return errorResponse(error, correlationId);
  }
}
