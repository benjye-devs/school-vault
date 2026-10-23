import { requireActor } from '@/server/auth/guards';
import { errorResponse, fail } from '@/server/http';
import { readOfficeBytes } from '@/server/materials/office-cache';
import { readOfficeMedia } from '@/server/materials/office-preview';
import { authoriseMaterialRead } from '@/server/services/materials';

/**
 * One picture embedded in a presentation or document, for the reader.
 *
 * The name is matched against the archive's own entries, so no path from the
 * client is ever resolved against the filesystem or storage.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const material = await authoriseMaterialRead(actor, id);

    const name = new URL(request.url).searchParams.get('name');
    if (!name) return fail('The picture was not specified.', 400);

    const bytes = await readOfficeBytes(material);
    const media = readOfficeMedia(bytes, name);
    if (!media) return fail('That picture is not part of this material.', 404, 'not_found');

    return new Response(new Uint8Array(media.bytes), {
      status: 200,
      headers: {
        'Content-Type': media.contentType,
        'Content-Length': String(media.bytes.byteLength),
        'Cache-Control': 'private, max-age=600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
      },
    });
  } catch (error) {
    const response = errorResponse(error);
    if (response.status === 401) {
      return fail('Please sign in to read this material.', 401, 'unauthorized');
    }
    return response;
  }
}
