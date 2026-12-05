import { env } from '@/lib/env';
import { clientIp, errorResponse, fail, json } from '@/server/http';
import { rateLimit } from '@/server/rate-limit';
import { processWhatsAppWebhook } from '@/server/whatsapp';

/**
 * GET: Meta's webhook subscription handshake.
 *
 * Meta calls this once when the callback URL is configured and expects the
 * challenge value echoed back verbatim as plain text.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');

  if (
    mode === 'subscribe' &&
    env.whatsappVerifyToken &&
    token === env.whatsappVerifyToken &&
    typeof challenge === 'string'
  ) {
    return new Response(challenge, {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    });
  }

  return new Response('Forbidden', { status: 403 });
}

/**
 * POST: receive document messages.
 *
 * The raw body is verified against Meta's HMAC signature before the service
 * downloads or stores anything. Meta retries non-2xx responses, so a verified
 * payload is acknowledged even when a single document is rejected.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    if (!env.whatsappAppSecret || !env.whatsappAccessToken) {
      return fail('WhatsApp is not configured on this server.', 503, 'not_configured');
    }

    const limit = await rateLimit(`whatsapp_webhook:${clientIp(request) ?? 'unknown'}`, 120, 60);
    if (!limit.allowed) {
      return fail('Too many requests.', 429, 'rate_limited');
    }

    const body = await request.text();
    const signature = request.headers.get('x-hub-signature-256');

    const result = await processWhatsAppWebhook(
      body,
      signature,
      env.whatsappAppSecret,
      env.whatsappAccessToken,
    );

    if (!result.success && result.errors[0] === 'Invalid webhook signature') {
      return fail('Invalid signature.', 401, 'unauthorized');
    }

    if (!result.success) {
      // The individual failures are already stored as FAILED submissions.
      return json({ ok: true, processed: result.processed }, 200);
    }

    return json({ ok: true, processed: result.processed });
  } catch (error) {
    return errorResponse(error);
  }
}
