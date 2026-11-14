import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import {
  MAX_BULK_MATERIALS,
  copyMaterials,
  deleteMaterials,
  moveMaterials,
} from '@/server/services/materials';

const bodySchema = z.object({
  action: z.enum(['move', 'copy', 'delete']),
  materialIds: z.array(z.uuid()).min(1).max(MAX_BULK_MATERIALS),
  topic: z.string().max(300).nullable().optional(),
});

/**
 * Bulk file operations for the folder view.
 *
 * The service layer is the authority: only an administrator may move, copy or
 * bulk-delete, and the destination path is validated there.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const { action, materialIds, topic } = await parseBody(request, bodySchema);

    if (action === 'move') {
      const result = await moveMaterials(actor, materialIds, topic ?? null);
      return json({ ok: true, ...result });
    }
    if (action === 'copy') {
      const materials = await copyMaterials(actor, materialIds, topic ?? null);
      return json({ ok: true, copied: materials.length, materials }, { status: 201 });
    }
    const result = await deleteMaterials(actor, materialIds);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
