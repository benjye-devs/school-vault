'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * A small client-side helper for the forms in the interface.
 *
 * Every form posts to a route handler, which performs the authorisation
 * checks on the server. The interface only reflects the result.
 */
export function useApiForm<T = Record<string, unknown>>() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(
    action: () => Promise<{ ok: boolean; error?: string }>,
    options: { refresh?: boolean } = {},
  ): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error ?? 'Something went wrong.');
        return false;
      }
      if (options.refresh !== false) {
        router.refresh();
      }
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { error, busy, submit, setError };
}

/** GET JSON from an API route and normalise the response. */
export async function apiGet<T = unknown>(
  url: string,
): Promise<{ ok: boolean; error?: string; data?: T }> {
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (!response.ok) {
    return {
      ok: false,
      error:
        typeof payload.error === 'string' ? payload.error : 'Something went wrong. Please try again.',
    };
  }

  return { ok: true, data: payload as T };
}

/** POST JSON to an API route and normalise the response. */
export async function apiPost<T = unknown>(
  url: string,
  body: unknown,
): Promise<{
  ok: boolean;
  error?: string;
  data?: T;
  /** HTTP status of the response (e.g. 429 / 503), when available. */
  status?: number;
  /** Parsed `Retry-After` header (seconds) for 429/503 responses. */
  retryAfterSeconds?: number;
}> {
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (!response.ok) {
    const retryAfterHeader = response.headers.get('Retry-After');
    const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : undefined;
    return {
      ok: false,
      status: response.status,
      retryAfterSeconds:
        retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds)
          ? retryAfterSeconds
          : undefined,
      error:
        typeof payload.error === 'string' ? payload.error : 'Something went wrong. Please try again.',
    };
  }

  return { ok: true, status: response.status, data: payload as T };
}

/** PATCH JSON to an API route and normalise the response. */
export async function apiPatch<T = unknown>(
  url: string,
  body: unknown,
): Promise<{ ok: boolean; error?: string; data?: T }> {
  const response = await fetch(url, {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (!response.ok) {
    return {
      ok: false,
      error:
        typeof payload.error === 'string' ? payload.error : 'Something went wrong. Please try again.',
    };
  }

  return { ok: true, data: payload as T };
}

/** DELETE an API route and normalise the response. */
export async function apiDelete<T = unknown>(
  url: string,
  body?: unknown,
): Promise<{ ok: boolean; error?: string; data?: T }> {
  const response = await fetch(url, {
    method: 'DELETE',
    credentials: 'include',
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (!response.ok) {
    return {
      ok: false,
      error:
        typeof payload.error === 'string' ? payload.error : 'Something went wrong. Please try again.',
    };
  }

  return { ok: true, data: payload as T };
}

/** Announce a successful attendance mutation to live dashboard panels. */
export function announceAttendanceChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('classvault:attendance'));
  }
}
