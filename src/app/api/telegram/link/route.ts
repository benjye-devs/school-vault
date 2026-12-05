import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { getTelegramLinkStatus } from '@/server/telegram';

/** Status of the signed-in representative's Telegram link. */
export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    const status = await getTelegramLinkStatus(actor);
    return json({ ok: true, status });
  } catch (error) {
    return errorResponse(error);
  }
}
