import { z } from 'zod';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { createTelegramLinkCode } from '@/server/telegram';

const schema = z.object({}).optional();

/** Generate a one-time Telegram account-linking code (course representatives only). */
export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    await parseBody(request, schema);
    const result = await createTelegramLinkCode(actor);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
