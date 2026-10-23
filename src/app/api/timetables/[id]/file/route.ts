import { getTimetable } from '@/server/services/timetables';
import { errorResponse, fail } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { getStorage } from '@/server/storage';

/**
 * Serve the stored timetable document.
 *
 * Visibility is decided by the service query (and therefore by row-level
 * security): students only reach the active or superseded timetable, while a
 * proposal is limited to its uploader and administrators.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;

    const url = new URL(request.url);
    const disposition =
      url.searchParams.get('disposition') === 'attachment' ? 'attachment' : 'inline';

    const timetable = await getTimetable(actor, id);
    const storage = getStorage();

    const filename = timetable.originalFilename.replace(/["\r\n]/g, '_');
    const encoded = encodeURIComponent(filename);

    const signed = await storage.signedUrl(timetable.storagePath, 60).catch(() => null);
    if (signed) {
      const target = new URL(signed);
      if (disposition === 'attachment') {
        target.searchParams.set('download', filename);
      }
      return Response.redirect(target.toString(), 302);
    }

    const bytes = await storage.get(timetable.storagePath);

    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': timetable.fileType,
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
      return fail('Please sign in to open the timetable.', 401, 'unauthorized');
    }
    return response;
  }
}
