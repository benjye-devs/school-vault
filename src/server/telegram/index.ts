/**
 * Telegram Bot integration for ClassVault.
 *
 * Security model:
 * - Webhook requests are authenticated with X-Telegram-Bot-Api-Secret-Token.
 * - Telegram identity is mapped to a ClassVault profile through a one-time,
 *   hashed, expiring link code created by an authenticated course rep.
 * - Telegram usernames are never trusted for authorization.
 * - Every upload is re-checked against the linked profile's role/account state
 *   and active course_representatives assignment before any material is stored.
 * - Materials are created as normal pending rows through the existing material
 *   service/workflow (no auto-publish).
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { env } from '@/lib/env';
import type { Actor, Course, Material } from '@/lib/types';
import { withActor, type Db } from '@/server/db/client';
import { toIsoOrNull } from '@/server/db/values';
import { badRequest, forbidden, isAppError } from '@/server/errors';
import { canUploadIntoCourse } from '@/server/auth/guards';
import { listUploadableCourses } from '@/server/services/catalog';
import { listMaterials, uploadMaterial } from '@/server/services/materials';
import { uploadLimitFor, validateUpload } from '@/server/materials/file-policy';
import { logServerError, requestCorrelationId, safeErrorSummary } from '@/server/logging';

const LINK_CODE_TTL_MINUTES = 10;
const BOT_STATE_TTL_MINUTES = 20;
const TELEGRAM_MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024; // Bot API getFile limit for normal bots
const TELEGRAM_FILE_PATH_PATTERN = /^[A-Za-z0-9._/-]+$/;

const telegramUserSchema = z.object({
  id: z.number().int(),
  is_bot: z.boolean().optional(),
  username: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
});

const telegramChatSchema = z.object({
  id: z.number().int(),
  type: z.string(),
});

const telegramDocumentSchema = z.object({
  file_id: z.string().min(1),
  file_unique_id: z.string().optional(),
  file_name: z.string().optional(),
  mime_type: z.string().optional(),
  file_size: z.number().int().nonnegative().optional(),
});

const telegramMessageSchema = z.object({
  message_id: z.number().int(),
  date: z.number().int().optional(),
  text: z.string().optional(),
  caption: z.string().optional(),
  from: telegramUserSchema.optional(),
  chat: telegramChatSchema,
  document: telegramDocumentSchema.optional(),
});

const telegramUpdateSchema = z.object({
  update_id: z.number().int(),
  message: telegramMessageSchema.optional(),
  edited_message: telegramMessageSchema.optional(),
});

export type TelegramUpdate = z.infer<typeof telegramUpdateSchema>;

interface LinkRow {
  id: string;
  profile_id: string;
  telegram_user_id: string | number;
  telegram_chat_id: string | number;
  telegram_username: string | null;
  linked_at: unknown;
  revoked_at: unknown;
}

interface ProfileRow {
  id: string;
  index_number: string;
  display_name: string | null;
  role: Actor['role'];
  account_status: Actor['accountStatus'];
  registration_status: Actor['registrationStatus'];
  rejection_reason: string | null;
  must_change_password: boolean;
}

interface BotStateRow {
  telegram_user_id: string | number;
  profile_id: string | null;
  state: string;
  payload: unknown;
  expires_at: unknown;
}

export interface TelegramLinkStatus {
  linked: boolean;
  telegramUsername: string | null;
  linkedAt: string | null;
  canLink: boolean;
}

type UploadStep = 'course' | 'title' | 'academic_year' | 'semester' | 'document' | 'confirm_course';

interface UploadDraft {
  courseId?: string;
  courseLabel?: string;
  title?: string;
  academicYear?: string;
  semester?: number;
  step: UploadStep;
  fileId?: string;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
  detectedCourseId?: string;
  detectedCourseLabel?: string;
}

function readUploadDraft(payload: unknown): UploadDraft {
  if (typeof payload === 'string') {
    try {
      return readUploadDraft(JSON.parse(payload));
    } catch {
      return { step: 'course' };
    }
  }
  if (typeof payload === 'object' && payload !== null) {
    const draft = payload as Partial<UploadDraft>;
    return { ...draft, step: draft.step ?? 'course' };
  }
  return { step: 'course' };
}

function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function timingSafeEqualString(a: string, b: string): boolean {
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  if (aa.length !== bb.length) return false;
  return timingSafeEqual(aa, bb);
}

function normaliseBotUsername(value: string): string {
  return value.replace(/^@/, '').trim();
}

function compactText(value: string | null | undefined, max = 400): string | null {
  const text = value?.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function mapActor(row: ProfileRow): Actor {
  return {
    id: row.id,
    indexNumber: row.index_number,
    displayName: row.display_name,
    role: row.role,
    accountStatus: row.account_status,
    registrationStatus: row.registration_status,
    rejectionReason: row.rejection_reason,
    mustChangePassword: row.must_change_password,
    schoolId: row.index_number,
    school: {
      id: row.index_number,
      name: row.index_number,
      shortName: '',
      abbreviation: '',
      logoPath: '',
    },
  };
}

function isAllowedRepresentative(actor: Actor): boolean {
  return actor.role === 'course_rep' && actor.accountStatus === 'active' && actor.registrationStatus === 'approved';
}

async function withTelegramWebhook<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  return withActor(null, async (tx) => {
    await tx.query("SELECT set_config('app.telegram_webhook', '1', true)");
    return fn(tx);
  });
}

export function verifyTelegramWebhookSecret(headerValue: string | null): boolean {
  const secret = env.telegramWebhookSecret;
  if (!secret || !headerValue) return false;
  return timingSafeEqualString(headerValue, secret);
}

export function parseTelegramUpdate(rawBody: string): TelegramUpdate | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const result = telegramUpdateSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

export async function getTelegramLinkStatus(actor: Actor): Promise<TelegramLinkStatus> {
  const row = await withActor(actor.id, async (tx) => {
    const result = await tx.query<LinkRow>(
      `SELECT id, profile_id, telegram_user_id, telegram_chat_id, telegram_username, linked_at, revoked_at
         FROM public.telegram_account_links
        WHERE profile_id = $1 AND revoked_at IS NULL
        ORDER BY linked_at DESC
        LIMIT 1`,
      [actor.id],
    );
    return result.rows[0] ?? null;
  });
  return {
    linked: Boolean(row),
    telegramUsername: row?.telegram_username ?? null,
    linkedAt: toIsoOrNull(row?.linked_at) ?? null,
    canLink: isAllowedRepresentative(actor),
  };
}

export async function createTelegramLinkCode(actor: Actor): Promise<{ code: string; expiresAt: string; botUsername: string }> {
  if (!isAllowedRepresentative(actor)) {
    throw forbidden('Only approved, active course representatives can link a Telegram account.');
  }

  const code = randomBytes(9).toString('base64url'); // cryptographically random, URL-safe
  const codeHash = sha256Hex(code);
  const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MINUTES * 60_000);

  await withActor(actor.id, async (tx) => {
    // Invalidate previous unused codes for this profile.
    await tx.query(
      `UPDATE public.telegram_link_codes
          SET consumed_at = now()
        WHERE profile_id = $1 AND consumed_at IS NULL`,
      [actor.id],
    );
    await tx.query(
      `INSERT INTO public.telegram_link_codes (profile_id, code_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [actor.id, codeHash, expiresAt.toISOString()],
    );
  });

  return {
    code,
    expiresAt: expiresAt.toISOString(),
    botUsername: normaliseBotUsername(env.telegramBotUsername),
  };
}

export async function unlinkTelegramAccount(actor: Actor): Promise<void> {
  await withActor(actor.id, async (tx) => {
    const revoked = await tx.query<{ id: string }>(
      `UPDATE public.telegram_account_links
          SET revoked_at = now()
        WHERE profile_id = $1 AND revoked_at IS NULL
        RETURNING id`,
      [actor.id],
    );
    if (revoked.rows.length > 0) {
      await tx.query(
        `SELECT public.write_audit('telegram.unlinked', 'profile', $1, $2, $3)`,
        [actor.id, JSON.stringify({ source: 'account_page' }), actor.id],
      );
    }
  });
  await withTelegramWebhook(async (tx) => {
    await tx.query(`DELETE FROM public.telegram_bot_states WHERE profile_id = $1`, [actor.id]);
  });
}

async function getActiveLinkByTelegramUserId(telegramUserId: number): Promise<LinkRow | null> {
  return withTelegramWebhook(async (tx) => {
    const result = await tx.query<LinkRow>(
      `SELECT id, profile_id, telegram_user_id, telegram_chat_id, telegram_username, linked_at, revoked_at
         FROM public.telegram_account_links
        WHERE telegram_user_id = $1 AND revoked_at IS NULL
        LIMIT 1`,
      [telegramUserId],
    );
    return result.rows[0] ?? null;
  });
}

async function loadActorForProfile(profileId: string): Promise<Actor | null> {
  const row = await withActor(profileId, async (tx) => {
    const result = await tx.query<ProfileRow>(
      `SELECT id, index_number, display_name, role, account_status,
              registration_status, rejection_reason, must_change_password
         FROM public.profiles
        WHERE id = $1
        LIMIT 1`,
      [profileId],
    );
    return result.rows[0] ?? null;
  });
  return row ? mapActor(row) : null;
}

async function getLinkedActorByTelegramUserId(telegramUserId: number): Promise<{ actor: Actor; link: LinkRow } | null> {
  const link = await getActiveLinkByTelegramUserId(telegramUserId);
  if (!link) return null;
  const actor = await loadActorForProfile(link.profile_id);
  if (!actor) return null;
  return { actor, link };
}

async function upsertBotState(telegramUserId: number, profileId: string | null, state: string, payload: unknown): Promise<void> {
  await withTelegramWebhook(async (tx) => {
    await tx.query(
      `INSERT INTO public.telegram_bot_states (telegram_user_id, profile_id, state, payload, expires_at)
       VALUES ($1, $2, $3, $4::jsonb, now() + ($5 * interval '1 minute'))
       ON CONFLICT (telegram_user_id) DO UPDATE
         SET profile_id = EXCLUDED.profile_id,
             state = EXCLUDED.state,
             payload = EXCLUDED.payload,
             expires_at = EXCLUDED.expires_at,
             updated_at = now()`,
      [telegramUserId, profileId, state, JSON.stringify(payload ?? {}), BOT_STATE_TTL_MINUTES],
    );
  });
}

async function clearBotState(telegramUserId: number): Promise<void> {
  await withTelegramWebhook(async (tx) => {
    await tx.query(`DELETE FROM public.telegram_bot_states WHERE telegram_user_id = $1`, [telegramUserId]);
  });
}

async function getBotState(telegramUserId: number): Promise<BotStateRow | null> {
  return withTelegramWebhook(async (tx) => {
    const result = await tx.query<BotStateRow>(
      `SELECT telegram_user_id, profile_id, state, payload, expires_at
         FROM public.telegram_bot_states
        WHERE telegram_user_id = $1 AND expires_at > now()
        LIMIT 1`,
      [telegramUserId],
    );
    return result.rows[0] ?? null;
  });
}

async function claimUpdate(updateId: number, telegramUserId: number | null, messageId: number | null, action: string): Promise<boolean> {
  return withTelegramWebhook(async (tx) => {
    const result = await tx.query<{ update_id: string | number }>(
      `INSERT INTO public.telegram_processed_updates (update_id, telegram_user_id, message_id, action)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (update_id) DO NOTHING
       RETURNING update_id`,
      [updateId, telegramUserId, messageId, action],
    );
    return result.rows.length > 0;
  });
}

async function telegramApi<T>(method: string, body: Record<string, unknown>): Promise<T> {
  const token = env.telegramBotToken;
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not configured.');
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.description ?? `Telegram API ${method} failed (${response.status}).`);
  }
  return payload.result as T;
}

async function sendMessage(chatId: number, text: string): Promise<void> {
  const chunkSize = 3500;
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += chunkSize) chunks.push(text.slice(i, i + chunkSize));
  for (const chunk of chunks.length > 0 ? chunks : ['']) {
    await telegramApi('sendMessage', {
      chat_id: chatId,
      text: chunk,
      disable_web_page_preview: true,
    });
  }
}

/**
 * Telegram file paths look like `documents/file_123.pdf`. Reject anything with
 * a scheme, traversal segments, or foreign host so the server never requests an
 * attacker-controlled URL (SSRF hardening).
 */
function normaliseTelegramFilePath(value: string): string | null {
  if (value.length > 512) return null;
  if (!TELEGRAM_FILE_PATH_PATTERN.test(value)) return null;
  if (value.startsWith('/') || value.endsWith('/')) return null;
  if (value.includes('..') || value.includes('//')) return null;
  return value;
}

async function getTelegramFilePath(fileId: string): Promise<{ filePath: string; fileSize?: number }> {
  const result = await telegramApi<{ file_path?: string; file_size?: number }>('getFile', { file_id: fileId });
  const filePath = result.file_path ? normaliseTelegramFilePath(result.file_path) : null;
  if (!filePath) throw badRequest('Telegram could not provide the file for download.');
  return { filePath, fileSize: result.file_size };
}

async function downloadTelegramFile(filePath: string, maxBytes: number): Promise<Buffer> {
  const token = env.telegramBotToken;
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not configured.');
  const safePath = normaliseTelegramFilePath(filePath);
  if (!safePath) throw badRequest('Telegram could not provide the file for download.');
  const url = new URL(`https://api.telegram.org/file/bot${token}/${safePath}`);
  if (url.protocol !== 'https:' || url.hostname !== 'api.telegram.org') {
    throw badRequest('Telegram could not provide the file for download.');
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Telegram file download failed (${response.status}).`);
  const contentLength = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw badRequest(`That file is too large. The maximum Telegram upload size is ${Math.floor(maxBytes / (1024 * 1024))} MB.`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxBytes) {
    throw badRequest(`That file is too large. The maximum Telegram upload size is ${Math.floor(maxBytes / (1024 * 1024))} MB.`);
  }
  return bytes;
}

function getCommand(text: string | undefined): { command: string; arg: string } | null {
  const trimmed = text?.trim();
  if (!trimmed?.startsWith('/')) return null;
  const [token, ...rest] = trimmed.split(/\s+/);
  const command = token.split('@')[0]?.toLowerCase() ?? '';
  return { command, arg: rest.join(' ').trim() };
}

function helpText(): string {
  return [
    'ClassVault Telegram bot',
    '',
    'Commands:',
    '/link <code> - Link your ClassVault course representative account',
    '/upload - Submit manually (or just send a PDF, PPT, or PPTX and the details are detected)',
    '/status - Show link and submission status',
    '/cancel - Cancel the current upload',
    '/unlink - Unlink this Telegram account',
    '/help - Show this help',
    '',
    'Only approved, active course representatives can submit materials. Uploads are reviewed by an administrator before publishing.',
  ].join('\n');
}

async function requireLinkedRepresentative(telegramUserId: number): Promise<{ actor: Actor; link: LinkRow } | { error: string }> {
  const linked = await getLinkedActorByTelegramUserId(telegramUserId);
  if (!linked) {
    return { error: 'This Telegram account is not linked to ClassVault. Sign in to ClassVault as an approved course representative, generate a link code, then send /link <code>.' };
  }
  const { actor } = linked;
  if (actor.accountStatus !== 'active') return { error: 'Your ClassVault account is not active. Contact an administrator.' };
  if (actor.registrationStatus !== 'approved') return { error: 'Your ClassVault account is not approved yet.' };
  if (actor.role === 'student') return { error: 'Students cannot upload materials through Telegram.' };
  if (actor.role !== 'course_rep') return { error: 'Only course representatives can upload materials through Telegram.' };
  return linked;
}

async function handleLinkCommand(chatId: number, telegramUserId: number, username: string | null, codeArg: string): Promise<void> {
  const code = codeArg.trim();
  if (!code) {
    await sendMessage(chatId, 'Usage: /link <code>\n\nGet a one-time code from your ClassVault account page (valid for 10 minutes).');
    return;
  }

  const codeHash = sha256Hex(code);
  const codeRow = await withTelegramWebhook(async (tx) => {
    const result = await tx.query<{ id: string; profile_id: string; expires_at: unknown }>(
      `SELECT id, profile_id, expires_at
         FROM public.telegram_link_codes
        WHERE code_hash = $1 AND consumed_at IS NULL
        LIMIT 1`,
      [codeHash],
    );
    return result.rows[0] ?? null;
  });
  if (!codeRow) {
    await sendMessage(chatId, 'That link code is invalid or has already been used.');
    return;
  }

  const expiresAt = new Date(String(codeRow.expires_at));
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
    await withTelegramWebhook(async (tx) => {
      await tx.query(`UPDATE public.telegram_link_codes SET consumed_at = now() WHERE id = $1`, [codeRow.id]);
    });
    await sendMessage(chatId, 'That link code has expired. Generate a new code in ClassVault.');
    return;
  }

  const actor = await loadActorForProfile(codeRow.profile_id);
  if (!actor) {
    await sendMessage(chatId, 'The ClassVault account for this code could not be found.');
    return;
  }
  if (!isAllowedRepresentative(actor)) {
    await sendMessage(chatId, 'Only approved, active course representatives can link Telegram. Contact an administrator if your role or approval status changed.');
    return;
  }

  const result = await withTelegramWebhook(async (tx) => {
    const existingUserLink = await tx.query<{ profile_id: string }>(
      `SELECT profile_id FROM public.telegram_account_links WHERE telegram_user_id = $1 AND revoked_at IS NULL LIMIT 1`,
      [telegramUserId],
    );
    const linkedProfileId = existingUserLink.rows[0]?.profile_id;
    if (linkedProfileId && linkedProfileId !== actor.id) {
      return { ok: false as const, message: 'This Telegram account is already linked to a different ClassVault account. Unlink it first.' };
    }

    const existingProfileLink = await tx.query<{ telegram_user_id: string | number }>(
      `SELECT telegram_user_id FROM public.telegram_account_links WHERE profile_id = $1 AND revoked_at IS NULL LIMIT 1`,
      [actor.id],
    );
    const existingTelegramId = existingProfileLink.rows[0]?.telegram_user_id;
    if (existingTelegramId !== undefined && Number(existingTelegramId) !== telegramUserId) {
      return { ok: false as const, message: 'This ClassVault account is already linked to a different Telegram account. Unlink it from ClassVault first.' };
    }

    // Consume the code atomically so two simultaneous /link requests cannot
    // both use a single-use code.
    const consumed = await tx.query<{ id: string }>(
      `UPDATE public.telegram_link_codes
          SET consumed_at = now()
        WHERE id = $1 AND consumed_at IS NULL AND expires_at > now()
        RETURNING id`,
      [codeRow.id],
    );
    if (consumed.rows.length === 0) {
      return { ok: false as const, message: 'That link code is no longer valid. Generate a new code in ClassVault.' };
    }

    await tx.query(
      `INSERT INTO public.telegram_account_links (profile_id, telegram_user_id, telegram_chat_id, telegram_username, linked_at, last_seen_at, revoked_at)
       VALUES ($1, $2, $3, $4, now(), now(), NULL)
       ON CONFLICT (telegram_user_id) WHERE revoked_at IS NULL DO UPDATE
         SET profile_id = EXCLUDED.profile_id,
             telegram_chat_id = EXCLUDED.telegram_chat_id,
             telegram_username = EXCLUDED.telegram_username,
             last_seen_at = now(),
             revoked_at = NULL`,
      [actor.id, telegramUserId, chatId, username],
    );

    await tx.query(
      `SELECT public.write_audit('telegram.linked', 'profile', $1, $2, $3)`,
      [actor.id, JSON.stringify({ telegramUserId, telegramUsername: username }), actor.id],
    );

    return { ok: true as const, actor };
  });

  if (!result.ok) {
    await sendMessage(chatId, result.message);
    return;
  }

  const courses = await listUploadableCourses(result.actor);
  const courseLines = courses.length > 0
    ? courses.map((c) => `- ${c.courseCode ?? c.courseName} (${c.courseName})`).join('\n')
    : '- No assigned courses found. Contact an administrator.';

  await sendMessage(chatId, `Telegram account linked successfully.\n\nYou can submit materials for:\n${courseLines}\n\nSend /upload to start a submission.`);
}

async function handleStatusCommand(chatId: number, telegramUserId: number): Promise<void> {
  const linked = await requireLinkedRepresentative(telegramUserId);
  if ('error' in linked) {
    await sendMessage(chatId, linked.error);
    return;
  }
  const courses = await listUploadableCourses(linked.actor);
  const courseLines = courses.length > 0
    ? courses.map((c) => `- ${c.courseCode ?? c.courseName} (${c.courseName})`).join('\n')
    : '- No assigned courses.';

  const submissions = await listMaterials(linked.actor, { uploadedBy: linked.actor.id, pageSize: 5 });
  const submissionLines = submissions.items.length > 0
    ? submissions.items
        .map((m) => `- ${m.title} (${m.courseCode ?? m.courseName}): ${m.status}${m.moderationFeedback ? ` - ${m.moderationFeedback}` : ''}`)
        .join('\n')
    : '- No submissions yet.';

  await sendMessage(
    chatId,
    `Linked as ${linked.actor.displayName ?? linked.actor.indexNumber} (${linked.actor.indexNumber}).\n\n` +
      `Assigned courses:\n${courseLines}\n\n` +
      `Recent submissions:\n${submissionLines}\n\n` +
      'Use /upload to submit a PDF, PPT, or PPTX.',
  );
}

async function handleUnlinkCommand(chatId: number, telegramUserId: number): Promise<void> {
  const linked = await getLinkedActorByTelegramUserId(telegramUserId);
  if (!linked) {
    await sendMessage(chatId, 'This Telegram account is not linked.');
    return;
  }
  await withTelegramWebhook(async (tx) => {
    await tx.query(
      `UPDATE public.telegram_account_links SET revoked_at = now() WHERE telegram_user_id = $1 AND revoked_at IS NULL`,
      [telegramUserId],
    );
    await tx.query(`DELETE FROM public.telegram_bot_states WHERE telegram_user_id = $1`, [telegramUserId]);
    await tx.query(
      `SELECT public.write_audit('telegram.unlinked', 'profile', $1, $2, $3)`,
      [linked.actor.id, JSON.stringify({ telegramUserId }), linked.actor.id],
    );
  });
  await sendMessage(chatId, 'Telegram account unlinked. You can link again with a new code from ClassVault.');
}

async function courseSelectionText(actor: Actor): Promise<string> {
  const courses = await listUploadableCourses(actor);
  if (courses.length === 0) return 'You have no assigned courses. Contact an administrator.';
  return `Choose a course by replying with its number:\n${courses.map((c, i) => `${i + 1}. ${c.courseCode ? `${c.courseCode} - ` : ''}${c.courseName}`).join('\n')}`;
}

function resolveCourseSelection(courses: Course[], answer: string): Course | null {
  const trimmed = answer.trim();
  const byNumber = /^\d+$/.test(trimmed) ? courses[Number(trimmed) - 1] : undefined;
  if (byNumber) return byNumber;
  const lower = trimmed.toLowerCase();
  return courses.find((c) => c.courseCode?.toLowerCase() === lower || c.courseName.toLowerCase() === lower)
    ?? courses.find((c) => c.courseCode?.toLowerCase().includes(lower) || c.courseName.toLowerCase().includes(lower))
    ?? null;
}

interface DetectedUpload {
  course: Course;
  title: string;
  academicYear: string;
  semester: number;
  confidence: 'high' | 'medium';
}

// Filenames commonly join words with underscores, which count as word
// characters, so these patterns avoid \b boundaries.
const UPLOAD_YEAR_PATTERN = /(20\d{2})\s*[/\-]\s*(20\d{2})/;
const UPLOAD_SEMESTER_PATTERNS = [
  /sem(?:ester)?\s*[-:]?\s*([1-3])(?![0-9])/i,
  /([1-3])(?![0-9])\s*sem(?:ester)?/i,
];

function matchTokens(value: string): string[] {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
}

function courseLabel(course: Course): string {
  return `${course.courseCode ? `${course.courseCode} - ` : ''}${course.courseName}`;
}

/**
 * Infer the upload metadata from a Telegram filename and its caption.
 *
 * Only courses the representative is currently assigned to are considered, so
 * detection cannot widen access. The course record itself supplies the academic
 * year and semester unless the filename/caption states them explicitly.
 */
function detectUploadMetadata(
  filename: string,
  caption: string | null,
  courses: Course[],
): DetectedUpload | null {
  if (courses.length === 0) return null;

  const baseName = filename.replace(/\.[a-z0-9]+$/i, ' ');
  const searchText = `${baseName} ${caption ?? ''}`;
  const searchTokens = matchTokens(searchText);
  const searchCompact = searchTokens.join('');

  let best: { course: Course; score: number } | null = null;
  let tied = false;

  for (const course of courses) {
    const code = (course.courseCode ?? '').trim();
    const compactCode = code.toLowerCase().replace(/[^a-z0-9]/g, '');
    const codeTokens = matchTokens(code);
    const nameTokens = matchTokens(course.courseName);
    let score = 0;

    if (compactCode.length >= 3 && searchCompact.includes(compactCode)) {
      score = 100;
    } else if (codeTokens.length > 0 && codeTokens.every((token) => searchTokens.includes(token))) {
      score = 95;
    } else if (nameTokens.length > 0 && nameTokens.every((token) => searchTokens.includes(token))) {
      score = 80;
    } else {
      const significant = nameTokens.filter((token) => token.length >= 4);
      if (significant.length > 0) {
        const hits = significant.filter((token) => searchTokens.includes(token)).length;
        if (hits > 0) score = 40 + Math.round((hits / significant.length) * 25);
      }
    }

    if (score === 0) continue;
    if (!best || score > best.score) {
      best = { course, score };
      tied = false;
    } else if (score === best.score) {
      tied = true;
    }
  }

  // A single possible destination is unambiguous even when the filename carries
  // no course identifier at all.
  if (!best) {
    if (courses.length !== 1) return null;
    return buildDetectedUpload(courses[0], baseName, caption, 'high');
  }

  const confidence = !tied && best.score >= 80 ? 'high' : 'medium';
  return buildDetectedUpload(best.course, baseName, caption, confidence);
}

function buildDetectedUpload(
  course: Course,
  baseName: string,
  caption: string | null,
  confidence: 'high' | 'medium',
): DetectedUpload {
  const searchText = `${baseName} ${caption ?? ''}`;
  const yearMatch = searchText.match(UPLOAD_YEAR_PATTERN);
  const academicYear = yearMatch ? `${yearMatch[1]}/${yearMatch[2]}` : course.academicYear;

  let semester = course.semester;
  for (const pattern of UPLOAD_SEMESTER_PATTERNS) {
    const match = searchText.match(pattern);
    if (match) {
      semester = Number(match[1]);
      break;
    }
  }
  if (!Number.isInteger(semester) || semester < 1 || semester > 3) semester = course.semester;

  const captionTitle = compactText(caption, 120) ?? '';
  let title = captionTitle;
  if (!title) {
    const stripped = baseName
      .replace(UPLOAD_YEAR_PATTERN, ' ')
      .replace(/sem(?:ester)?\s*[-:]?\s*[1-3](?![0-9])/gi, ' ')
      .replace(/[1-3](?![0-9])\s*sem(?:ester)?/gi, ' ')
      .replace(/[^a-z0-9]+/gi, ' ')
      .trim();
    const ignore = new Set([...matchTokens(course.courseCode ?? ''), ...matchTokens(course.courseName)]);
    const parts = matchTokens(stripped).filter((token) => !ignore.has(token));
    title = (parts.length > 0 ? parts.join(' ') : stripped).slice(0, 120);
    title = title.charAt(0).toUpperCase() + title.slice(1);
  }
  if (!title) title = course.courseName;

  return { course, title, academicYear, semester, confidence };
}

function uploadDraftFromDetection(
  detected: DetectedUpload,
  file: { file_id: string; file_name?: string; mime_type?: string; file_size?: number },
): UploadDraft {
  return {
    step: 'document',
    courseId: detected.course.id,
    courseLabel: courseLabel(detected.course),
    title: detected.title,
    academicYear: detected.academicYear,
    semester: detected.semester,
    fileId: file.file_id,
    fileName: file.file_name ?? 'telegram-document',
    mimeType: file.mime_type,
    fileSize: file.file_size,
    detectedCourseId: detected.course.id,
    detectedCourseLabel: courseLabel(detected.course),
  };
}

async function handleUploadCommand(chatId: number, telegramUserId: number): Promise<void> {
  const linked = await requireLinkedRepresentative(telegramUserId);
  if ('error' in linked) {
    await sendMessage(chatId, linked.error);
    return;
  }
  const courses = await listUploadableCourses(linked.actor);
  if (courses.length === 0) {
    await sendMessage(chatId, 'You have no active course assignments. Contact an administrator.');
    return;
  }
  const draft: UploadDraft = { step: 'course' };
  await upsertBotState(telegramUserId, linked.actor.id, 'upload', draft);
  await sendMessage(chatId, `${await courseSelectionText(linked.actor)}\n\nReply with a course number or code, or simply send the file and its details will be detected automatically.`);
}

async function handleUploadText(telegramUserId: number, chatId: number, text: string): Promise<boolean> {
  const state = await getBotState(telegramUserId);
  if (!state || state.state !== 'upload' || !state.profile_id) return false;
  const draft = readUploadDraft(state.payload);
  const linked = await getLinkedActorByTelegramUserId(telegramUserId);
  if (!linked || linked.actor.id !== state.profile_id) {
    await clearBotState(telegramUserId);
    await sendMessage(chatId, 'Your Telegram account is no longer linked. Link again before uploading.');
    return true;
  }
  const { actor } = linked;
  if (!isAllowedRepresentative(actor)) {
    await clearBotState(telegramUserId);
    await sendMessage(chatId, 'Your ClassVault account is no longer approved/active as a course representative.');
    return true;
  }

  const answer = text.trim();
  if (answer.toLowerCase() === '/cancel') {
    await clearBotState(telegramUserId);
    await sendMessage(chatId, 'Upload cancelled.');
    return true;
  }

  // Handle course confirmation from medium-confidence detection
  if (draft.step === 'confirm_course') {
    const lower = answer.toLowerCase().trim();
    if (lower === '1' || lower.startsWith('yes')) {
      // Revalidate course authorization using course from bot state
      const courseId = draft.detectedCourseId;
      if (!courseId) {
        await sendMessage(chatId, 'Course confirmation lost. Send /upload to start again.');
        await clearBotState(telegramUserId);
        return true;
      }
      const allowed = await canUploadIntoCourse(actor, courseId);
      if (!allowed) {
        await sendMessage(chatId, 'The selected course is no longer available. Please select from your assigned courses.');
        const courses = await listUploadableCourses(actor);
        const courseList = courses.map((c, i) => `${i + 1}. ${c.courseCode ?? ''} - ${c.courseName}`).join('\\n');
        await sendMessage(chatId, 'Your assigned courses:\\n' + courseList + '\\nSend the course number or code for your material.');
        // Clear detected course and reset step
        await upsertBotState(telegramUserId, actor.id, 'upload', {
          ...draft,
          step: 'course',
          courseId: undefined,
          courseLabel: undefined,
          fileId: undefined,
          fileName: undefined,
          mimeType: undefined,
          fileSize: undefined,
        });
        return true;
      }
      // Set the course in the draft. A detected file already carries all the
      // metadata, so complete the submission without further questions.
      draft.courseId = draft.detectedCourseId;
      draft.courseLabel = draft.detectedCourseLabel;
      if (draft.fileId && draft.title && draft.academicYear && draft.semester) {
        await uploadRetainedDocument(chatId, telegramUserId, actor, draft);
        return true;
      }
      draft.step = 'title';
      await upsertBotState(telegramUserId, actor.id, 'upload', draft);
      await sendMessage(chatId, `Course: ${draft.courseLabel}\\n\\nSend the material title (max 120 characters).`);
      return true;
    } else if (lower === '2' || lower.startsWith('no') || lower === 'nope') {
      // Reject the detected course; show assigned courses
      const courses = await listUploadableCourses(actor);
      if (courses.length === 0) {
        await sendMessage(chatId, 'You have no assigned courses. Contact an administrator.');
        // Clear detected course info
        await upsertBotState(telegramUserId, actor.id, 'upload', {
          ...draft,
          step: 'course',
          courseId: undefined,
          courseLabel: undefined,
          fileId: undefined,
          fileName: undefined,
          mimeType: undefined,
          fileSize: undefined,
        });
        return true;
      }
      const courseList = courses.map((c, i) => `${i + 1}. ${c.courseCode ?? ''} - ${c.courseName}`).join('\\n');
      await sendMessage(chatId, 'Your assigned courses:\\n' + courseList + '\\nSend the course number or code for your material.');
      // Reset step to course selection, retain original document info
      await upsertBotState(telegramUserId, actor.id, 'upload', {
        ...draft,
        step: 'course',
        courseId: undefined,
        courseLabel: undefined,
      });
      return true;
    } else {
      // Invalid response; re-prompt
      await sendMessage(chatId, 'Please reply with 1 for Yes or 2 for No.');
      return true;
    }
  }

  if (draft.step === 'course') {
    const courses = await listUploadableCourses(actor);
    const course = resolveCourseSelection(courses, answer);
    if (!course) {
      await sendMessage(chatId, `Unknown course. ${await courseSelectionText(actor)}`);
      return true;
    }
    const allowed = await canUploadIntoCourse(actor, course.id);
    if (!allowed) {
      await sendMessage(chatId, 'You are not currently assigned to that course.');
      return true;
    }
    draft.courseId = course.id;
    draft.courseLabel = courseLabel(course);
    // When a document was retained because its course could not be detected,
    // infer the remaining metadata from that file and finish in one reply.
    if (draft.fileId) {
      const inferred = detectUploadMetadata(draft.fileName ?? '', null, [course]);
      draft.title = draft.title || inferred?.title || course.courseName;
      draft.academicYear = draft.academicYear || inferred?.academicYear || course.academicYear;
      draft.semester = draft.semester || inferred?.semester || course.semester;
      await uploadRetainedDocument(chatId, telegramUserId, actor, draft);
      return true;
    }
    draft.step = 'title';
    await upsertBotState(telegramUserId, actor.id, 'upload', draft);
    await sendMessage(chatId, `Course: ${draft.courseLabel}\n\nSend the material title (max 120 characters).`);
    return true;
  }

  if (draft.step === 'title') {
    const title = compactText(answer, 120);
    if (!title) {
      await sendMessage(chatId, 'Please send a non-empty title.');
      return true;
    }
    draft.title = title;
    draft.step = 'academic_year';
    await upsertBotState(telegramUserId, actor.id, 'upload', draft);
    await sendMessage(chatId, 'Send the academic year (for example 2025/2026).');
    return true;
  }

  if (draft.step === 'academic_year') {
    const year = compactText(answer, 40);
    if (!year) {
      await sendMessage(chatId, 'Please send a non-empty academic year.');
      return true;
    }
    draft.academicYear = year;
    draft.step = 'semester';
    await upsertBotState(telegramUserId, actor.id, 'upload', draft);
    await sendMessage(chatId, 'Choose semester: send 1, 2, or 3.');
    return true;
  }

  if (draft.step === 'semester') {
    const semester = Number(answer);
    if (!Number.isInteger(semester) || semester < 1 || semester > 3) {
      await sendMessage(chatId, 'Please send 1, 2, or 3.');
      return true;
    }
    draft.semester = semester;

    // If we have a retained fileId from medium-confidence detection,
    // automatically download the original document and upload it.
    // The representative does NOT need to resend the document.
    if (draft.fileId) {
      await uploadRetainedDocument(chatId, telegramUserId, actor, draft);
      return true;
    }

    draft.step = 'document';
    await upsertBotState(telegramUserId, actor.id, 'upload', draft);
    await sendMessage(chatId, 'Now send the file as a document. Only PDF, PPT, and PPTX are accepted. Send /cancel to stop.');
    return true;
  }

  return false;
}

function restrictedExtension(filename: string): string | null {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  return ['pdf', 'ppt', 'pptx'].includes(extension) ? extension : null;
}

function sanitiseFilename(name: string): string {
  const base = name.replace(/[\\/]/g, '_').replace(/[^\w.\- ()]/g, '_').replace(/^\.+/, '_');
  const trimmed = base.trim();
  return (trimmed.length > 0 ? trimmed : 'telegram-document').slice(0, 180);
}

/**
 * Detect the upload details directly from a document sent in chat.
 *
 * A high-confidence match is uploaded immediately. An ambiguous course costs
 * one yes/no confirmation; a file with no course identifier costs one course
 * selection. In every case the file is retained, so it never has to be resent.
 */
async function detectAndStageUpload(
  chatId: number,
  telegramUserId: number,
  actor: Actor,
  file: { file_id: string; file_name?: string; mime_type?: string; file_size?: number },
  caption: string | null,
): Promise<void> {
  const courses = await listUploadableCourses(actor);
  if (courses.length === 0) {
    await sendMessage(chatId, 'You have no active course assignments. Contact an administrator.');
    return;
  }

  const detected = detectUploadMetadata(file.file_name ?? '', caption, courses);
  if (!detected) {
    await upsertBotState(telegramUserId, actor.id, 'upload', {
      step: 'course',
      fileId: file.file_id,
      fileName: file.file_name ?? 'telegram-document',
      mimeType: file.mime_type,
      fileSize: file.file_size,
    });
    await sendMessage(chatId, `I couldn't detect the course from that file. ${await courseSelectionText(actor)}`);
    return;
  }

  if (!(await canUploadIntoCourse(actor, detected.course.id))) {
    await sendMessage(chatId, 'You are not currently assigned to that course.');
    return;
  }

  const draft = uploadDraftFromDetection(detected, file);
  if (detected.confidence === 'medium') {
    await upsertBotState(telegramUserId, actor.id, 'upload', { ...draft, step: 'confirm_course' });
    await sendMessage(
      chatId,
      `Is this ${draft.courseLabel} - ${draft.title}? Reply 1 to upload it, or 2 to choose a different course.`,
    );
    return;
  }

  await uploadRetainedDocument(chatId, telegramUserId, actor, draft);
}

async function handleUploadDocument(
  chatId: number,
  telegramUserId: number,
  file: { file_id: string; file_name?: string; mime_type?: string; file_size?: number },
  caption: string | null,
): Promise<void> {
  const linked = await requireLinkedRepresentative(telegramUserId);
  if ('error' in linked) {
    await sendMessage(chatId, linked.error);
    return;
  }
  const { actor } = linked;
  const state = await getBotState(telegramUserId);
  const manual = state && state.state === 'upload' && state.profile_id === actor.id
    ? readUploadDraft(state.payload)
    : null;

  if (!manual || manual.step !== 'document' || !manual.title || !manual.academicYear || !manual.semester) {
    await detectAndStageUpload(chatId, telegramUserId, actor, file, caption);
    return;
  }
  const draft = manual;

  const filename = sanitiseFilename(file.file_name ?? 'telegram-document');

  // Use the retained fileId from medium-confidence detection if available,
  // otherwise download from the newly-sent Telegram message.
  const fileIdToUse = draft.fileId ?? file.file_id;

  const extension = restrictedExtension(filename);
  if (!extension) {
    await sendMessage(chatId, 'Only PDF, PPT, and PPTX files are accepted.');
    return;
  }
  const maxBytes = Math.min(TELEGRAM_MAX_DOWNLOAD_BYTES, uploadLimitFor(extension));
  if (file.file_size !== undefined && file.file_size > maxBytes) {
    await sendMessage(chatId, `That file is too large. The maximum upload size is ${Math.floor(maxBytes / (1024 * 1024))} MB.`);
    return;
  }

  let bytes: Buffer;
  try {
    const fileInfo = await getTelegramFilePath(fileIdToUse);
    if (fileInfo.fileSize !== undefined && fileInfo.fileSize > maxBytes) {
      await sendMessage(chatId, `That file is too large. The maximum upload size is ${Math.floor(maxBytes / (1024 * 1024))} MB.`);
      return;
    }
    bytes = await downloadTelegramFile(fileInfo.filePath, maxBytes);
  } catch (error) {
    const summary = safeErrorSummary(error);
    logServerError('telegram.download.failed', { telegramUserId, summary });
    await sendMessage(chatId, 'The file could not be downloaded from Telegram. Please try again.');
    return;
  }

  const contentSha256 = sha256Hex(bytes);

  try {
    // Validate before writing anything. The material service validates again.
    validateUpload({
      filename,
      declaredType: file.mime_type ?? null,
      size: bytes.length,
      bytes,
    });

    const material: Material = await uploadMaterial(actor, {
      courseId: draft.courseId ?? '',
      title: draft.title ?? '',
      academicYear: draft.academicYear ?? '',
      semester: draft.semester!,
      file: {
        filename,
        declaredType: file.mime_type ?? null,
        size: bytes.length,
        bytes,
      },
    });

    await clearBotState(telegramUserId);
    await sendMessage(
      chatId,
      `Submission received.\n\n${material.title}\nCourse: ${draft.courseLabel ?? ''}\nStatus: pending administrator review.\n\nYou will see it in ClassVault only after approval.`,
    );
    await withTelegramWebhook(async (tx) => {
      await tx.query(`SELECT public.write_audit('telegram.material.submitted', 'material', $1, $2, $3)`, [
        material.id,
        JSON.stringify({
          courseId: draft.courseId,
          telegramUserId,
          title: material.title,
          fileName: filename,
          fileSize: bytes.length,
          sha256: contentSha256,
        }),
        actor.id,
      ]);
    });
  } catch (error) {
    const summary = safeErrorSummary(error);
    logServerError('telegram.upload.failed', { telegramUserId, summary });
    await sendMessage(
      chatId,
      isAppError(error) ? error.message : 'The material could not be saved. Please try again.',
    );
  }
}

/**
 * Download the originally-retained Telegram document using the stored fileId
 * and upload it through the existing uploadMaterial() pipeline.
 *
 * This is called after the representative has completed all required metadata
 * (course, title, academic year, semester) following a medium-confidence course
 * detection. The original file_id is used — the representative does not need
 * to resend the document.
 */
async function uploadRetainedDocument(
  chatId: number,
  telegramUserId: number,
  actor: Actor,
  draft: UploadDraft,
): Promise<void> {
  const filename = sanitiseFilename(draft.fileName ?? 'telegram-document');
  const extension = restrictedExtension(filename);
  if (!extension) {
    await sendMessage(chatId, 'Only PDF, PPT, and PPTX files are accepted.');
    return;
  }
  const maxBytes = Math.min(TELEGRAM_MAX_DOWNLOAD_BYTES, uploadLimitFor(extension));

  let bytes: Buffer;
  try {
    const fileInfo = await getTelegramFilePath(draft.fileId!);
    if (fileInfo.fileSize !== undefined && fileInfo.fileSize > maxBytes) {
      await sendMessage(
        chatId,
        `That file is too large. The maximum upload size is ${Math.floor(maxBytes / (1024 * 1024))} MB.`
      );
      return;
    }
    bytes = await downloadTelegramFile(fileInfo.filePath, maxBytes);
  } catch (error) {
    const summary = safeErrorSummary(error);
    logServerError('telegram.retained.download.failed', { telegramUserId, fileId: draft.fileId, summary });
    await sendMessage(chatId, 'The retained file could not be downloaded from Telegram. Please try sending /upload to start again.');
    return;
  }

  const contentSha256 = sha256Hex(bytes);

  try {
    // Validate before writing anything. The material service validates again.
    validateUpload({
      filename,
      declaredType: draft.mimeType as string | null,
      size: bytes.length,
      bytes,
    });

    const material: Material = await uploadMaterial(actor, {
      courseId: draft.courseId ?? '',
      title: draft.title ?? '',
      academicYear: draft.academicYear ?? '',
      semester: draft.semester!,
      file: {
        filename,
        declaredType: draft.mimeType as string | null,
        size: bytes.length,
        bytes,
      },
    });

    await clearBotState(telegramUserId);
    await sendMessage(
      chatId,
      `Submission received.\n\n${material.title}\nCourse: ${draft.courseLabel ?? ''}\nStatus: pending administrator review.\n\nYou will see it in ClassVault only after approval.`,
    );
    await withTelegramWebhook(async (tx) => {
      await tx.query(`SELECT public.write_audit('telegram.material.submitted', 'material', $1, $2, $3)`, [
        material.id,
        JSON.stringify({
          courseId: draft.courseId,
          telegramUserId,
          title: material.title,
          fileName: filename,
          fileSize: bytes.length,
          sha256: contentSha256,
        }),
        actor.id,
      ]);
    });
  } catch (error) {
    const summary = safeErrorSummary(error);
    logServerError('telegram.upload.failed', { telegramUserId, summary });
    await sendMessage(
      chatId,
      isAppError(error) ? error.message : 'The material could not be saved. Please try again.',
    );
  }
}

async function handleCommand(chatId: number, telegramUserId: number, username: string | null, text: string): Promise<void> {
  const command = getCommand(text);
  if (!command) return;
  switch (command.command) {
    case '/start':
    case '/help':
      await sendMessage(chatId, helpText());
      return;
    case '/link':
      await handleLinkCommand(chatId, telegramUserId, username, command.arg);
      return;
    case '/upload':
      await handleUploadCommand(chatId, telegramUserId);
      return;
    case '/status':
      await handleStatusCommand(chatId, telegramUserId);
      return;
    case '/unlink':
      await handleUnlinkCommand(chatId, telegramUserId);
      return;
    case '/cancel':
      await clearBotState(telegramUserId);
      await sendMessage(chatId, 'Upload cancelled.');
      return;
    default:
      await sendMessage(chatId, `Unknown command. ${helpText()}`);
  }
}

async function processMessage(update: TelegramUpdate): Promise<void> {
  const message = update.message ?? update.edited_message;
  if (!message?.from || message.from.is_bot) return;
  if (message.chat.type !== 'private') {
    await sendMessage(message.chat.id, 'Please use this bot in a private chat so we can verify your identity.');
    return;
  }

  const telegramUserId = message.from.id;
  const username = message.from.username ? normaliseBotUsername(message.from.username) : null;
  await withTelegramWebhook(async (tx) => {
    await tx.query(
      `UPDATE public.telegram_account_links
          SET last_seen_at = now(), telegram_username = COALESCE($2, telegram_username)
        WHERE telegram_user_id = $1 AND revoked_at IS NULL`,
      [telegramUserId, username],
    );
  });

  if (message.document) {
    await handleUploadDocument(message.chat.id, telegramUserId, message.document, message.caption ?? null);
    return;
  }

  const text = message.text ?? message.caption;
  if (!text) {
    await sendMessage(message.chat.id, 'Send /help to see available commands.');
    return;
  }

  const command = getCommand(text);
  if (command) {
    await handleCommand(message.chat.id, telegramUserId, username, text);
    return;
  }

  const handled = await handleUploadText(telegramUserId, message.chat.id, text);
  if (!handled) {
    await sendMessage(message.chat.id, 'Send /help to see available commands.');
  }
}

export interface TelegramWebhookResult {
  ok: boolean;
  processed: boolean;
  ignored?: boolean;
}

/**
 * Process a verified Telegram update. Idempotency is enforced with the
 * update_id unique key, so Telegram retries never create duplicate materials.
 */
export async function processTelegramUpdate(update: TelegramUpdate): Promise<TelegramWebhookResult> {
  const message = update.message ?? update.edited_message;
  const telegramUserId = message?.from?.id ?? null;
  const messageId = message?.message_id ?? null;
  const action = message?.document ? 'document' : getCommand(message?.text)?.command ?? 'message';

  const claimed = await claimUpdate(update.update_id, telegramUserId, messageId, action);
  if (!claimed) return { ok: true, processed: false, ignored: true };

  try {
    await processMessage(update);
    return { ok: true, processed: true };
  } catch (error) {
    logServerError('telegram.update.failed', {
      updateId: update.update_id,
      correlationId: await requestCorrelationId(),
      summary: safeErrorSummary(error),
    });
    // The update is claimed; report success so Telegram does not retry a
    // permanently failing update in a tight loop. The failure is logged.
    return { ok: true, processed: false };
  }
}
