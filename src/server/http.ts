/**
 * Small helpers shared by the API route handlers.
 */
import { NextResponse } from 'next/server';
import { ZodError, type ZodType } from 'zod';
import { isAppError } from '@/server/errors';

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
export function errorResponse(error: unknown): NextResponse {
  if (isAppError(error)) {
    return fail(error.message, error.status, error.code);
  }
  if (error instanceof ZodError) {
    const first = error.issues[0];
    return fail(first?.message ?? 'Invalid request.', 400, 'validation_error');
  }
  // Never leak internals to the client; log server-side only.
  console.error('[classvault] unhandled error:', error);
  return fail('Something went wrong. Please try again.', 500, 'server_error');
}

export async function parseBody<T>(
  request: Request,
  schema: ZodType<T>,
): Promise<T> {
  let raw: unknown;
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      raw = await request.json();
    } catch {
      throw new Error('Invalid JSON body.');
    }
  } else {
    const form = await request.formData();
    raw = Object.fromEntries(form.entries());
  }
  return schema.parse(raw);
}

/** Best-effort client IP for rate limiting and the audit trail. */
export function clientIp(request: Request): string | null {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.headers.get('x-real-ip') ?? null;
}

export function userAgent(request: Request): string | null {
  return request.headers.get('user-agent');
}
