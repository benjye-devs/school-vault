/**
 * Small helpers shared by the API route handlers.
 */
import { NextResponse } from 'next/server';
import { isIP } from 'node:net';
import { ZodError, type ZodType } from 'zod';
import { badRequest, isAppError } from '@/server/errors';
import { attachCorrelationId, logServerError } from '@/server/logging';

export function json<T>(
  data: T,
  status: number | { status?: number } = 200,
): NextResponse {
  const code = typeof status === 'number' ? status : (status.status ?? 200);
  return NextResponse.json(data as unknown as Record<string, unknown>, { status: code });
}

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ ok: true, ...(data as object) }, { status });
}

export function fail(message: string, status = 400, code = 'bad_request'): NextResponse {
  return NextResponse.json({ ok: false, error: message, code }, { status });
}

/** Translate any thrown value into a safe JSON error response. */
export function errorResponse(error: unknown, correlationId?: string): NextResponse {
  let response: NextResponse;

  if (isAppError(error)) {
    if (error.status >= 500) {
      logServerError(error, { correlationId, event: 'request_failed' });
    }
    response = fail(error.message, error.status, error.code);
    if (error.status === 429) {
      response.headers.set('Retry-After', String(error.retryAfterSeconds ?? 60));
    } else if (error.status === 503) {
      // Busy infrastructure (e.g. database connection wait timed out under a
      // login burst): tell clients when to retry instead of hammering.
      response.headers.set('Retry-After', String(error.retryAfterSeconds ?? 5));
    }
  } else if (error instanceof ZodError) {
    const first = error.issues[0];
    response = fail(first?.message ?? 'Invalid request.', 400, 'validation_error');
  } else {
    // Never leak internals to the client; write a redacted structured log.
    logServerError(error, { correlationId });
    response = fail('Something went wrong. Please try again.', 500, 'server_error');
  }

  return correlationId ? attachCorrelationId(response, correlationId) : response;
}

export async function parseBody<T>(
  request: Request,
  schema: ZodType<T>,
): Promise<T> {
  let raw: unknown;
  const contentType = (request.headers.get('content-type') ?? '').toLowerCase();
  if (
    contentType.includes('multipart/form-data') ||
    contentType.includes('application/x-www-form-urlencoded')
  ) {
    try {
      const form = await request.formData();
      raw = Object.fromEntries(form.entries());
    } catch {
      throw badRequest('Invalid form body.');
    }
  } else {
    try {
      raw = await request.json();
    } catch {
      throw badRequest('Invalid JSON body.');
    }
  }
  return schema.parse(raw);
}

/**
 * Forwarded headers are only meaningful when a proxy we control writes them.
 * Vercel overwrites `x-forwarded-for` at the edge and exposes `VERCEL=1` at
 * runtime. Self-hosted deployments must opt in explicitly, and their own proxy
 * must strip client-supplied values before the request reaches the app.
 */
function forwardedHeadersAreTrusted(): boolean {
  return process.env.VERCEL === '1' || process.env.TRUST_PROXY_HEADERS === 'true';
}

/** Best-effort client IP for rate limiting and the audit trail. */
export function clientIp(request: Request): string | null {
  if (!forwardedHeadersAreTrusted()) return null;

  // Vercel keeps this header accurate even when another proxy sits in front of
  // it, unlike `x-forwarded-for`, which such a proxy may overwrite.
  if (process.env.VERCEL === '1') {
    const edge = normaliseIp(request.headers.get('x-vercel-forwarded-for'));
    if (edge) return edge;
  }

  // `x-real-ip` carries a single address written by the proxy.
  const real = normaliseIp(request.headers.get('x-real-ip'));
  if (real) return real;

  // Otherwise walk `x-forwarded-for` from the right. Each proxy appends the
  // address it saw, so the right-most valid entry is the one added by the
  // closest trusted proxy; anything to its left may have been sent by the
  // client and must not be trusted.
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const hops = forwarded.split(',');
    for (let index = hops.length - 1; index >= 0; index -= 1) {
      const ip = normaliseIp(hops[index]);
      if (ip) return ip;
    }
  }

  return null;
}

/** Strip an optional port and validate the remaining address. */
function normaliseIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();

  if (value.startsWith('[')) {
    // Bracketed IPv6, optionally followed by a port: [2001:db8::1]:443
    const end = value.indexOf(']');
    if (end > 0) value = value.slice(1, end);
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(value)) {
    // IPv4 with a port: 203.0.113.7:443
    value = value.slice(0, value.lastIndexOf(':'));
  }

  return isIP(value) ? value : null;
}

export function userAgent(request: Request): string | null {
  return request.headers.get('user-agent');
}
