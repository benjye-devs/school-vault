/**
 * Structured, privacy-safe server logging.
 *
 * Authentication and database diagnostics include a correlation ID so a login,
 * a session check and a dashboard request can be traced together in Vercel.
 * Passwords, raw session tokens, cookies and connection strings are never
 * written to logs.
 */
import { randomUUID } from 'node:crypto';
import { headers } from 'next/headers';

/**
 * Reuse Vercel's request ID when present, otherwise create one locally.
 *
 * Database helpers are also used by provisioning scripts, where there is no
 * request scope, so a missing `headers()` context must never break the call.
 */
export async function requestCorrelationId(): Promise<string> {
  try {
    const incoming = await headers();
    const candidate =
      incoming.get('x-request-id') ??
      incoming.get('x-vercel-request-id') ??
      incoming.get('x-amzn-trace-id');
    return candidate?.trim() || randomUUID();
  } catch {
    return randomUUID();
  }
}

/** Echo the correlation ID so a user can quote it in a support report. */
export function attachCorrelationId<T extends Response>(response: T, correlationId: string): T {
  response.headers.set('x-request-id', correlationId);
  return response;
}

/** Enough of an index number to recognise an account without exposing it. */
export function maskIndexNumber(value: string): string {
  const normalised = value.trim();
  if (normalised.length <= 4) return '*'.repeat(normalised.length || 1);
  return `${normalised.slice(0, 2)}${'*'.repeat(Math.max(2, normalised.length - 4))}${normalised.slice(-2)}`;
}

function redact(message: string): string {
  return message
    .replace(/(postgres(?:ql)?:\/\/)[^\s'"<>]+/gi, '$1[redacted]')
    .replace(/(password|passwd|pwd|token|secret|api[_-]?key|authorization|cookie|x-api-key)([:=]\s*)[^\s,;]+/gi, '$1$2[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/\bxkeysib-[A-Za-z0-9-]+/g, '[redacted-brevo-key]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, '[redacted-gemini-key]')
    .slice(0, 300);
}

/** A compact error summary safe to write to structured logs. */
export function safeErrorSummary(error: unknown): Record<string, string> {
  if (error instanceof Error) {
    const dbError = error as Error & { code?: unknown };
    return {
      name: error.name,
      code: typeof dbError.code === 'string' ? dbError.code : 'none',
      message: redact(error.message),
    };
  }
  return { name: 'UnknownError', code: 'none', message: redact(String(error)) };
}

function emit(category: string, event: string, fields: Record<string, unknown>): void {
  console.info(
    JSON.stringify({
      source: 'classvault',
      category,
      event,
      timestamp: new Date().toISOString(),
      ...fields,
    }),
  );
}

export function logAuth(event: string, fields: Record<string, unknown> = {}): void {
  emit('auth', event, fields);
}

export function logDatabase(event: string, fields: Record<string, unknown> = {}): void {
  emit('database', event, fields);
}

export function logServerError(
  error: unknown,
  fields: { correlationId?: string; event?: string; [key: string]: unknown } = {},
): void {
  const { correlationId, event, ...details } = fields;
  emit('server', event ?? 'unhandled_error', {
    correlationId: correlationId ?? null,
    ...details,
    ...safeErrorSummary(error),
  });
}
