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

const ALLOWED_SETTING_KEYS = ['cr_auto_publish', 'allow_admin_self_approval', 'track_downloads'] as const;
const schema = z.object({
  key: z.enum(ALLOWED_SETTING_KEYS),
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
