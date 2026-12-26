/**
 * Application error type.
 *
 * Services throw `AppError`; route handlers translate it into a JSON
 * response with the right status code. Page handlers translate it into a
 * redirect. Messages are written for end users and never leak internals.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;

  constructor(message: string, status = 400, code = 'bad_request', retryAfterSeconds?: number) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function unauthorized(message = 'You need to sign in to do that.'): AppError {
  return new AppError(message, 401, 'unauthorized');
}

export function forbidden(message = 'You do not have permission to do that.'): AppError {
  return new AppError(message, 403, 'forbidden');
}

export function notFound(message = 'That record could not be found.'): AppError {
  return new AppError(message, 404, 'not_found');
}

export function conflict(message: string): AppError {
  return new AppError(message, 409, 'conflict');
}

export function badRequest(message: string): AppError {
  return new AppError(message, 400, 'bad_request');
}

export function tooManyRequests(
  message = 'Too many requests. Please wait and try again.',
  retryAfterSeconds = 60,
): AppError {
  return new AppError(message, 429, 'rate_limited', retryAfterSeconds);
}

/**
 * A transient infrastructure failure. Callers must not translate this into an
 * authentication failure: the user's session may still be perfectly valid.
 */
export function serviceUnavailable(
  message = 'The service is temporarily unavailable. Please try again.',
): AppError {
  return new AppError(message, 503, 'service_unavailable');
}
