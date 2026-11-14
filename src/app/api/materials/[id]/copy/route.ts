import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { errorResponse, json, parseBody } from '@/server/http';
import { copyMaterials } from '@/server/services/materials';

const bodySchema = z.object({
  topic: z.string().max(300).nullable().optional(),
});

/** Copy one file into another folder. Administrators only. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const { topic } = await parseBody(request, bodySchema);
    const materials = await copyMaterials(actor, [id], topic ?? null);
    return json({ ok: true, material: materials[0] }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
