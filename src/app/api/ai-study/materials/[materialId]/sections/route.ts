import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { badRequest } from '@/server/errors';
import { errorResponse, json } from '@/server/http';
import { authoriseMaterialRead } from '@/server/services/materials';
import { listMaterialSections } from '@/server/services/study-ai';

export const maxDuration = 30;

const uuidSchema = z.string().uuid();

/**
 * Extract available pages or slides for an authorised material so the student
 * can optionally target a single page/slide in AI Study.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ materialId: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { materialId } = await context.params;
    if (!uuidSchema.safeParse(materialId).success) {
      throw badRequest('Invalid material identifier.');
    }

    const material = await authoriseMaterialRead(actor, materialId);
    const result = await listMaterialSections(material);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
