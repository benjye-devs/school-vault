import {
  clearSessionCookie,
  destroySession,
  readSessionToken,
} from '@/server/auth/session';
import { errorResponse, json } from '@/server/http';
import {
  attachCorrelationId,
  logAuth,
  requestCorrelationId,
  safeErrorSummary,
} from '@/server/logging';

/**
 * Sign out locally even when the database is briefly unavailable.
 *
 * The cookie is the credential the browser sends, so it is always cleared. A
 * failed revocation is logged with a correlation ID and reported to the client
 * as a warning; the token hash expires on its own if the retry never succeeds.
 */
export async function POST(): Promise<Response> {
  const correlationId = await requestCorrelationId();

  let token: string | null;
  try {
    token = await readSessionToken();
  } catch (error) {
    logAuth('logout_cookie_read_failed', {
      correlationId,
      ...safeErrorSummary(error),
    });
    return errorResponse(error, correlationId);
  }

  let sessionRevoked = false;
  let revocationError: unknown = null;

  if (token) {
    try {
      await destroySession(token);
      sessionRevoked = true;
    } catch (error) {
      revocationError = error;
      logAuth('logout_session_revocation_failed', {
        correlationId,
        ...safeErrorSummary(error),
      });
    }
  }

  const response = json({
    ok: true,
    sessionRevoked,
    ...(revocationError
      ? { warning: 'Signed out locally. The server will finish closing the session shortly.' }
      : {}),
  });

  try {
    clearSessionCookie(response);
  } catch (error) {
    logAuth('logout_cookie_clear_failed', {
      correlationId,
      ...safeErrorSummary(error),
    });
    return errorResponse(error, correlationId);
  }

  logAuth('logout_completed', {
    correlationId,
    hadToken: Boolean(token),
    sessionRevoked,
  });
  return attachCorrelationId(response, correlationId);
}
