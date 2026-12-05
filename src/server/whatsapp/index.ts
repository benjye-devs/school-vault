/**
 * WhatsApp Business Cloud API integration for ClassVault.
 *
 * Receives documents forwarded by course representatives from WhatsApp groups,
 * validates them, stores them privately, and marks them as PENDING_REVIEW until
 * an administrator approves them as ClassVault course materials.
 *
 * Architecture:
 *  - Webhook: POST /api/webhooks/whatsapp (signature verification + parsing)
 *  - Service layer: this file (media download, validation, storage, DB writes)
 *  - Storage: private bucket path `whatsapp-pending/{submission_id}/...`
 *  - DB: public.whatsapp_material_submissions (RLS enforced)
 *  - Approval: administrator uses the existing moderation/publish workflow.
 *
 * Key design decisions:
 *  - The raw request body is checked against Meta's HMAC-SHA256 signature
 *    before anything is downloaded or written.
 *  - Webhook deliveries are idempotent via the unique whatsapp_message_id.
 *  - SHA-256 is stored for duplicate detection across deliveries.
 *  - A sender is matched against a ClassVault index number when possible; an
 *    unmapped sender still produces a FAILED record for the administrator.
 *  - All database writes run as `classvault_app` under RLS. The signed webhook
 *    sets a transaction-local flag that only the system policy understands.
 */

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { withActor, type Db } from '@/server/db/client';
import { getStorage } from '@/server/storage';
import { validateUpload } from '@/server/materials/file-policy';
import { AppError } from '@/server/errors';
import { env } from '@/lib/env';

const documentSchema = z.object({
  id: z.string().min(1),
  filename: z.string().nullish(),
  mimeType: z.string().nullish(),
  size: z.number().nullish(),
});

const messageSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  timestamp: z.string().optional(),
  type: z.string(),
  caption: z.string().nullish(),
  document: documentSchema.optional(),
});

const webhookSchema = z.object({
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              value: z
                .object({
                  messages: z.array(messageSchema).optional(),
                })
                .optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

type WhatsAppMessage = z.infer<typeof messageSchema>;

export interface WhatsAppDocumentMessage {
  messageId: string;
  senderNumber: string;
  filename: string;
  mimeType: string | null;
  caption: string | null;
  mediaId: string;
}

export interface WhatsAppWebhookResult {
  success: boolean;
  processed: number;
  errors: string[];
}

/** Normalise a WhatsApp sender id to E.164 (`+` followed by digits). */
export function normaliseWhatsAppNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  return `+${digits}`;
}

/**
 * Verify Meta's `X-Hub-Signature-256` header.
 *
 * Meta computes `sha256=` + HMAC-SHA256(raw request body, app secret). Using a
 * plain hash or a concatenated secret would accept forged payloads, so the
 * comparison is done with `timingSafeEqual`.
 */
export function verifyWhatsAppSignature(
  rawBody: string,
  headerSignature: string | null,
  appSecret: string,
): boolean {
  if (!headerSignature || !appSecret) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(headerSignature.trim());
  if (!match) return false;

  const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest();
  const actual = Buffer.from(match[1], 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Pull every document message out of a webhook payload. */
export function extractDocumentMessages(rawBody: string): WhatsAppDocumentMessage[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return [];
  }

  const result = webhookSchema.safeParse(parsed);
  if (!result.success) return [];

  const messages: WhatsAppDocumentMessage[] = [];
  for (const entry of result.data.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const message of change.value?.messages ?? []) {
        if (message.type !== 'document' || !message.document) continue;
        const senderNumber = normaliseWhatsAppNumber(message.from);
        if (!senderNumber) continue;
        messages.push({
          messageId: message.id,
          senderNumber,
          filename: message.document.filename?.trim() || 'document',
          mimeType: message.document.mimeType?.trim() || null,
          caption: message.caption?.trim() || null,
          mediaId: message.document.id,
        });
      }
    }
  }
  return messages;
}

/** Run a webhook database operation with the system-only RLS flag set. */
async function withWebhook<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  return withActor(null, async (tx) => {
    await tx.query("SELECT set_config('app.whatsapp_webhook', '1', true)");
    return fn(tx);
  });
}

async function findSubmissionId(tx: Db, messageId: string): Promise<string | null> {
  const result = await tx.query<{ id: string }>(
    'SELECT id FROM public.whatsapp_material_submissions WHERE whatsapp_message_id = $1 LIMIT 1',
    [messageId],
  );
  return result.rows[0]?.id ?? null;
}

async function lookupSenderProfile(tx: Db, senderNumber: string): Promise<string | null> {
  const result = await tx.query<{ id: string }>(
    `SELECT id FROM public.profiles
      WHERE upper(index_number) = upper($1)
         OR lower(email) = lower($1)
      LIMIT 1`,
    [senderNumber],
  );
  return result.rows[0]?.id ?? null;
}

async function identifyCourse(tx: Db, caption: string | null): Promise<string | null> {
  if (!caption) return null;
  const token = caption
    .split('|')[0]
    .split('-')[0]
    .trim()
    .replace(/[^a-zA-Z0-9]/g, '');
  if (!token) return null;
  const result = await tx.query<{ id: string }>(
    'SELECT id FROM public.courses WHERE upper(course_code) = upper($1) LIMIT 1',
    [token],
  );
  return result.rows[0]?.id ?? null;
}

/**
 * Download a media object from WhatsApp.
 *
 * The Graph API media endpoint returns JSON containing a short-lived CDN URL;
 * the bytes are then fetched from that URL with the same bearer token.
 */
async function downloadMedia(mediaId: string, accessToken: string): Promise<Buffer> {
  const metadataUrl = `https://graph.facebook.com/${env.whatsappGraphApiVersion}/${encodeURIComponent(mediaId)}`;
  const metadataResponse = await fetch(metadataUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (!metadataResponse.ok) {
    throw new Error(`WhatsApp media metadata failed (${metadataResponse.status})`);
  }

  const metadata = (await metadataResponse.json()) as { url?: string };
  if (!metadata.url) throw new Error('WhatsApp media metadata had no download URL');

  const mediaResponse = await fetch(metadata.url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (!mediaResponse.ok) {
    throw new Error(`WhatsApp media download failed (${mediaResponse.status})`);
  }

  return Buffer.from(await mediaResponse.arrayBuffer());
}

async function recordFailedSubmission(input: {
  messageId: string;
  senderNumber: string;
  filename: string | null;
  reason: string;
}): Promise<void> {
  await withWebhook(async (tx) => {
    const existing = await findSubmissionId(tx, input.messageId);
    if (existing) return;

    const profileId = await lookupSenderProfile(tx, input.senderNumber);
    await tx.query(
      `INSERT INTO public.whatsapp_material_submissions (
         whatsapp_message_id, whatsapp_sender_id, submitted_by_user_id,
         original_filename, status, rejection_reason
       ) VALUES ($1, $2, $3, $4, 'FAILED', $5)`,
      [input.messageId, input.senderNumber, profileId, input.filename, input.reason],
    );
  });
}

/** Process one document message. Returns the submission id on success. */
async function processDocument(
  message: WhatsAppDocumentMessage,
  accessToken: string,
): Promise<{ submissionId?: string; duplicate?: boolean; error?: string }> {
  const existing = await withWebhook((tx) => findSubmissionId(tx, message.messageId));
  if (existing) return { submissionId: existing, duplicate: true };

  let bytes: Buffer;
  try {
    bytes = await downloadMedia(message.mediaId, accessToken);
  } catch {
    await recordFailedSubmission({
      messageId: message.messageId,
      senderNumber: message.senderNumber,
      filename: message.filename,
      reason: 'The document could not be downloaded from WhatsApp.',
    });
    return { error: 'Media download failed' };
  }

  let validated: ReturnType<typeof validateUpload>;
  try {
    validated = validateUpload({
      filename: message.filename,
      declaredType: message.mimeType,
      size: bytes.length,
      bytes,
    });
  } catch (error) {
    await recordFailedSubmission({
      messageId: message.messageId,
      senderNumber: message.senderNumber,
      filename: message.filename,
      reason:
        error instanceof AppError
          ? error.message
          : 'The document did not pass file validation.',
    });
    return { error: 'File validation failed' };
  }

  const submissionId = randomUUID();
  const safeFilename =
    message.filename
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 180) || 'document';
  const storagePath = `whatsapp-pending/${submissionId}/${safeFilename}`;
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  try {
    await getStorage().put(storagePath, bytes, validated.contentType);
  } catch {
    await recordFailedSubmission({
      messageId: message.messageId,
      senderNumber: message.senderNumber,
      filename: message.filename,
      reason: 'The document could not be stored securely.',
    });
    return { error: 'Storage failed' };
  }

  try {
    await withWebhook(async (tx) => {
      const duplicate = await findSubmissionId(tx, message.messageId);
      if (duplicate) return;

      const profileId = await lookupSenderProfile(tx, message.senderNumber);
      const courseId = await identifyCourse(tx, message.caption);

      await tx.query(
        `INSERT INTO public.whatsapp_material_submissions (
           whatsapp_message_id, whatsapp_sender_id, submitted_by_user_id,
           proposed_course_id, original_filename, storage_path, mime_type,
           file_size, file_sha256, message_caption, status
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'PENDING_REVIEW'
         )`,
        [
          message.messageId,
          message.senderNumber,
          profileId,
          courseId,
          validated.originalFilename,
          storagePath,
          validated.contentType,
          bytes.length,
          sha256,
          message.caption,
        ],
      );
    });
  } catch {
    return { error: 'The submission could not be recorded.' };
  }

  return { submissionId };
}

/**
 * Verify, parse and process a WhatsApp webhook delivery.
 *
 * The return value is intentionally small: the webhook always acknowledges a
 * well-formed request with 200 so Meta does not retry endlessly, while genuine
 * failures are stored as FAILED submissions for an administrator to review.
 */
export async function processWhatsAppWebhook(
  rawBody: string,
  signature: string | null,
  appSecret: string,
  accessToken: string,
): Promise<WhatsAppWebhookResult> {
  if (!verifyWhatsAppSignature(rawBody, signature, appSecret)) {
    return { success: false, processed: 0, errors: ['Invalid webhook signature'] };
  }

  const messages = extractDocumentMessages(rawBody);
  if (messages.length === 0) {
    return { success: true, processed: 0, errors: [] };
  }

  let processed = 0;
  const errors: string[] = [];

  for (const message of messages) {
    try {
      const outcome = await processDocument(message, accessToken);
      if (outcome.error) {
        errors.push(outcome.error);
      } else {
        processed += 1;
      }
    } catch {
      errors.push('An unexpected error occurred while processing a document.');
    }
  }

  return { success: errors.length === 0, processed, errors };
}
