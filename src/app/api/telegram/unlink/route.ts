import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { unlinkTelegramAccount } from '@/server/telegram';

/** Unlink the signed-in representative's Telegram account. */
export async function POST(): Promise<Response> {
  try {
    const actor = await requireActor();
    await unlinkTelegramAccount(actor);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
