import { authoriseAttachmentRead } from '@/server/services/assignments';
import { errorResponse, fail } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { getStorage } from '@/server/storage';

/**
 * Serve an assignment attachment.
 *
 * The caller is authorised first; only then is the object read. With Supabase
 * Storage the browser is redirected to a short-lived signed URL, otherwise the
 * bytes are streamed through the application.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; attachmentId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id, attachmentId } = await context.params;

    const url = new URL(request.url);
    const disposition =
      url.searchParams.get('disposition') === 'attachment' ? 'attachment' : 'inline';

    const attachment = await authoriseAttachmentRead(actor, id, attachmentId);
    const storage = getStorage();

    const filename = attachment.originalFilename.replace(/["\r\n]/g, '_');
    const encoded = encodeURIComponent(filename);

    const signed = await storage.signedUrl(attachment.storagePath, 60).catch(() => null);
    if (signed) {
      const target = new URL(signed);
      if (disposition === 'attachment') {
        target.searchParams.set('download', filename);
      }
      return Response.redirect(target.toString(), 302);
    }

    const bytes = await storage.get(attachment.storagePath);

    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': attachment.fileType,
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
