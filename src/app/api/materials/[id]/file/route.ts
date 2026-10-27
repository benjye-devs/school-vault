import { authoriseFileAccess } from '@/server/services/materials';
import { previewKind } from '@/server/materials/file-policy';
import { errorResponse, fail } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { getStorage } from '@/server/storage';

/**
 * How long the storage redirect stays valid.
 *
 * A video is fetched in byte ranges over its whole length, so its signed URL
 * must outlive playback. A document only needs long enough for the browser to
 * follow the redirect and start the download.
 */
function signedUrlLifetime(filename: string, disposition: string): number {
  return disposition === 'inline' && previewKind(filename) === 'video' ? 60 * 60 : 60;
}

/**
 * Serve the stored file.
 *
 * The caller is authorised first; only then is the object read. With Supabase
 * Storage the browser is redirected to a short-lived signed URL, otherwise the
 * bytes are streamed through the application.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;

    const url = new URL(request.url);
    const disposition = url.searchParams.get('disposition') === 'attachment' ? 'attachment' : 'inline';

    const { material } = await authoriseFileAccess(actor, id, disposition);
    const storage = getStorage();

    const filename = material.originalFilename.replace(/["\r\n]/g, '_');
    const encoded = encodeURIComponent(filename);

    const signed = await storage
      .signedUrl(material.storagePath, signedUrlLifetime(material.originalFilename, disposition))
      .catch(() => null);
    if (signed) {
      const target = new URL(signed);
      // Supabase turns the presence of `download` into a Content-Disposition
      // attachment. Adding it unconditionally made "Preview" save the file
      // instead of opening it, so it is only set for real downloads.
      if (disposition === 'attachment') {
        target.searchParams.set('download', filename);
      }
      return Response.redirect(target.toString(), 302);
    }

    const bytes = await storage.get(material.storagePath);

    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': material.fileType,
        'Content-Length': String(bytes.byteLength),
        'Content-Disposition': `${disposition}; filename="${encoded}"; filename*=UTF-8''${encoded}`,
        'Cache-Control': 'private, max-age=0, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      },
    });
  } catch (error) {
    const response = errorResponse(error);
    if (response.status === 401) {
      return fail('Please sign in to open this file.', 401, 'unauthorized');
    }
    return response;
  }
}
