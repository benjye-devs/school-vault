import { env } from '@/lib/env';
import { clientIp, errorResponse, fail, json } from '@/server/http';
import { rateLimit } from '@/server/rate-limit';
import { parseTelegramUpdate, processTelegramUpdate, verifyTelegramWebhookSecret } from '@/server/telegram';

/**
 * POST: receive Telegram bot updates.
 *
 * Telegram sends the configured secret token in the
 * X-Telegram-Bot-Api-Secret-Token header. Requests without a valid token are
 * rejected before any update is parsed, downloaded or written.
 *
 * Telegram retries non-2xx responses. Verified updates are therefore
 * acknowledged with 200 even when an individual action (for example an invalid
 * link code or oversized document) was rejected; the bot replies to the user
 * with the reason instead.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    if (!env.hasTelegram) {
      return fail('Telegram is not configured on this server.', 503, 'not_configured');
    }

    const secretHeader = request.headers.get('x-telegram-bot-api-secret-token');
    if (!verifyTelegramWebhookSecret(secretHeader)) {
      return fail('Invalid webhook secret.', 401, 'unauthorized');
    }

    const limit = await rateLimit(`telegram_webhook:${clientIp(request) ?? 'unknown'}`, 120, 60);
    if (!limit.allowed) {
      return fail('Too many requests.', 429, 'rate_limited');
    }

    const body = await request.text();
    const update = parseTelegramUpdate(body);
    if (!update) {
      // A verified but malformed update is acknowledged so Telegram does not
      // redeliver it endlessly.
      return json({ ok: true, processed: false });
    }

    const result = await processTelegramUpdate(update);
    return json({ ok: result.ok, processed: result.processed, ignored: result.ignored ?? false });
  } catch (error) {
    return errorResponse(error);
  }
}
