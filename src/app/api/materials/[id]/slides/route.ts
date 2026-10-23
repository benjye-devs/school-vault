import { requireActor } from '@/server/auth/guards';
import { errorResponse, fail, json } from '@/server/http';
import { previewKind } from '@/server/materials/file-policy';
import { readOfficeBytes } from '@/server/materials/office-cache';
import { isReadableOfficeFile, readOfficeOutline } from '@/server/materials/office-preview';
import { authoriseMaterialRead, recordMaterialView } from '@/server/services/materials';

/**
 * A readable version of a material, for the in-page reader.
 *
 * PDFs and pictures are rendered by the browser straight from the file route,
 * so this endpoint only answers with the kind; presentations and documents are
 * unpacked here into their text and pictures.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const material = await authoriseMaterialRead(actor, id);

    const kind = previewKind(material.originalFilename);
    if (kind === 'pdf' || kind === 'image') {
      return json({ ok: true, kind });
    }

    const extension = (material.originalFilename.split('.').pop() ?? '').toLowerCase();
    if (kind === null || !isReadableOfficeFile(extension)) {
      return json({
        ok: true,
        kind: 'unsupported',
        reason: 'This file type cannot be read here. Download it to open it on your device.',
      });
    }

    const bytes = await readOfficeBytes(material);
    const outline = readOfficeOutline(bytes, extension);
    if (!outline) {
      return json({
        ok: true,
        kind: 'unsupported',
        reason: 'This file could not be read here. Download it to open it on your device.',
      });
    }

    await recordMaterialView(actor, id);

    return json({ ok: true, ...outline });
  } catch (error) {
    const response = errorResponse(error);
    if (response.status === 401) {
      return fail('Please sign in to read this material.', 401, 'unauthorized');
    }
    return response;
  }
}
