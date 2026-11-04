/**
 * Browser helper for uploads that are too large for a single serverless
 * request.
 *
 * Hosting providers cap a request body at a few megabytes, so the file is sent
 * straight to private storage with a short-lived signed URL. The server only
 * receives the file's metadata, then verifies the stored object before writing
 * a database row. When storage cannot issue signed URLs (the local filesystem
 * during development), the caller falls back to the normal multipart route.
 */

/** Files above this size skip the application's request body entirely. */
export const DIRECT_UPLOAD_THRESHOLD_BYTES = 4 * 1024 * 1024;

export function shouldUploadDirectly(file: File): boolean {
  return file.size > DIRECT_UPLOAD_THRESHOLD_BYTES;
}

export async function readPayload(response: Response): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function uploadError(
  response: Response,
  payload: Record<string, unknown>,
  fallback: string,
): string {
  if (typeof payload.error === 'string') return payload.error;
  if (response.status === 413) {
    return 'That file is too large for the server to accept in one request. Please try a smaller file.';
  }
  return `${fallback} (HTTP ${response.status})`;
}

export type DirectUploadOutcome =
  | { status: 'uploaded' }
  | { status: 'fallback' }
  | { status: 'failed'; message: string };

export interface DirectUploadOptions {
  file: File;
  prepareUrl: string;
  prepareBody: Record<string, unknown>;
  finalizeUrl: string;
  /** Property name of the server-generated id in the preparation response. */
  idField: 'materialId' | 'timetableId' | 'attachmentId';
  /** Build the JSON body sent to the finalisation route. */
  finalizeBody: (id: string) => Record<string, unknown>;
}

export async function uploadDirectly(
  options: DirectUploadOptions,
): Promise<DirectUploadOutcome> {
  const { file } = options;

  const prepareResponse = await fetch(options.prepareUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options.prepareBody),
  });
  const prepared = await readPayload(prepareResponse);
  if (!prepareResponse.ok) {
    return {
      status: 'failed',
      message: uploadError(prepareResponse, prepared, 'The upload could not be prepared.'),
    };
  }
  if (prepared.direct !== true) return { status: 'fallback' };

  const id = typeof prepared[options.idField] === 'string' ? (prepared[options.idField] as string) : '';
  const signedUrl = typeof prepared.signedUrl === 'string' ? prepared.signedUrl : '';
  const contentType =
    typeof prepared.contentType === 'string'
      ? prepared.contentType
      : 'application/octet-stream';

  if (!id || !signedUrl) {
    return { status: 'failed', message: 'The upload could not be prepared. Please try again.' };
  }

  let stored: Response;
  try {
    stored = await fetch(signedUrl, {
      method: 'PUT',
      headers: { 'content-type': contentType, 'x-upsert': 'false' },
      body: file,
    });
  } catch (error) {
    // A network-level failure here (CORS, DNS, offline, blocked host) never
    // reaches the application server, so report which host was unreachable.
    const host = (() => {
      try {
        return new URL(signedUrl).host;
      } catch {
        return 'the storage server';
      }
    })();
    const detail = error instanceof Error && error.message ? `: ${error.message}` : '';
    return {
      status: 'failed',
      message: `The storage server (${host}) could not be reached${detail}.`,
    };
  }
  if (!stored.ok) {
    return {
      status: 'failed',
      message:
        stored.status === 413
          ? 'The storage server rejected that file as too large.'
          : `The storage server rejected the file (HTTP ${stored.status}).`,
    };
  }

  const finaliseResponse = await fetch(options.finalizeUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options.finalizeBody(id)),
  });
  const finalised = await readPayload(finaliseResponse);
  if (!finaliseResponse.ok) {
    return {
      status: 'failed',
      message: uploadError(finaliseResponse, finalised, 'The upload was not accepted.'),
    };
  }

  return { status: 'uploaded' };
}
