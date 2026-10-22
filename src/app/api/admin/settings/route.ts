import { z } from 'zod';
import { listSettings, updateSetting } from '@/server/services/admin';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    const settings = await listSettings(actor);
    return json({ ok: true, settings });
  } catch (error) {
    return errorResponse(error);
  }
}

const schema = z.object({
  key: z.string().min(1),
  enabled: z.boolean(),
});

export async function PATCH(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, schema);
    await updateSetting(actor, body.key, body.enabled);
    return json({ ok: true, message: 'The setting has been saved.' });
  } catch (error) {
    return errorResponse(error);
  }
}
