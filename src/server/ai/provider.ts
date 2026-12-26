/**
 * Shared AI client for the learning system — the single provider boundary.
 *
 * Every AI feature (topics, explanations, flashcards, quizzes, tutor chat,
 * material summaries and timetable extraction) calls through here so the API
 * key stays server-side, every request has the same timeout, duplicate
 * concurrent work is collapsed, and usage is recorded without ever leaking a
 * key or the lecture text into logs.
 *
 * The provider speaks the de-facto-standard OpenAI-compatible
 * `POST /v1/chat/completions` shape with plain `fetch` (no SDK dependency).
 * It defaults to Arena (`https://api.arena.ai/v1`, model `arena-auto`) but
 * any compatible gateway works via `AI_BASE_URL` / `AI_MODEL` — see
 * `src/lib/env.ts`.
 *
 * Media limits: text and image blocks translate directly (images become
 * `image_url` data URIs). Video and document blocks have no portable
 * equivalent in chat-completions APIs, so they fail with a clear,
 * actionable message instead of a provider error — callers are expected to
 * extract text (see `src/server/materials/text-extraction.ts`) or send
 * page images for those files.
 *
 * Conversations are stateless: follow-up turns pass `history` explicitly
 * instead of relying on server-side provider state.
 */
import { env } from '@/lib/env';
import type { Actor } from '@/lib/types';
import { badRequest, isAppError, serviceUnavailable } from '@/server/errors';
import { logServerError } from '@/server/logging';
import { withActor } from '@/server/db/client';

export type AiMediaBlock =
  | { type: 'image'; data: string; mime_type: string }
  | { type: 'video'; data: string; mime_type: string }
  | { type: 'document'; data: string; mime_type: string };

export type AiInput = Array<AiMediaBlock | { type: 'text'; text: string }>;

/** One earlier turn of a stateless conversation. */
export interface AiHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiInteractionOptions {
  actor: Actor;
  materialId?: string;
  operation: string;
  systemInstruction: string;
  input: unknown;
  /** Earlier conversation turns, oldest first. */
  history?: AiHistoryTurn[];
  /** When set, the provider is asked for a JSON-only reply. */
  responseSchema?: unknown;
}

export interface AiInteractionResult {
  text: string;
  durationMs: number;
}

export const AI_NOT_CONFIGURED_MESSAGE =
  'The AI Study Assistant is not configured yet. Ask an administrator to set AI_API_KEY on the server.';

/** Collapse concurrent identical work in this server instance. */
const inflight = new Map<string, Promise<AiInteractionResult>>();

export function aiConfigured(): boolean {
  return Boolean(env.aiApiKey);
}

type MediaBlockShape = { type?: unknown; data?: unknown; mime_type?: unknown; text?: unknown };

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

type ChatMessage =
  | { role: 'system' | 'user' | 'assistant'; content: string | ContentPart[] };

function unsupportedMediaError(type: string): Error {
  if (type === 'video') {
    return badRequest(
      'The AI provider cannot read videos directly. Please upload a text-based document or transcript for this material instead.',
    );
  }
  return badRequest(
    'The AI provider cannot read this file directly (only text and images are supported). Please use a text-based PDF or document, or upload page images instead.',
  );
}

function toContent(input: unknown): string | ContentPart[] {
  if (typeof input === 'string') return input;
  if (!Array.isArray(input)) {
    return typeof input === 'undefined' ? '' : JSON.stringify(input);
  }
  const parts: ContentPart[] = [];
  for (const block of input as MediaBlockShape[]) {
    if (typeof block === 'string') {
      parts.push({ type: 'text', text: block });
      continue;
    }
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text') {
      parts.push({ type: 'text', text: String(block.text ?? '') });
    } else if (block.type === 'image') {
      parts.push({
        type: 'image_url',
        image_url: { url: `data:${String(block.mime_type ?? 'image/png')};base64,${String(block.data ?? '')}` },
      });
    } else if (block.type === 'video' || block.type === 'document') {
      throw unsupportedMediaError(block.type);
    } else if (typeof block.text === 'string') {
      parts.push({ type: 'text', text: block.text });
    }
  }
  return parts;
}

function buildMessages(options: AiInteractionOptions): ChatMessage[] {
  const messages: ChatMessage[] = [];
  if (options.systemInstruction) {
    messages.push({ role: 'system', content: options.systemInstruction });
  }
  for (const turn of options.history ?? []) {
    messages.push({ role: turn.role, content: turn.content });
  }
  messages.push({ role: 'user', content: toContent(options.input) });
  return messages;
}

function chatCompletionsUrl(): string {
  const base = env.aiBaseUrl.replace(/\/+$/, '');
  const versioned = base.endsWith('/v1') ? base : `${base}/v1`;
  return `${versioned}/chat/completions`;
}

async function postChat(body: Record<string, unknown>): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.aiTimeoutMs);
  try {
    return await fetch(chatCompletionsUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.aiApiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw serviceUnavailable(
        'The AI Study Assistant took too long to respond. Please try again in a moment.',
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function extractText(payload: unknown): string {
  const root = payload as {
    choices?: Array<{ message?: { content?: unknown } }>;
  } | null;
  const content = root?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        const shape = part as { type?: unknown; text?: unknown };
        return shape?.type === 'text' && typeof shape.text === 'string' ? shape.text : '';
      })
      .join('')
      .trim();
  }
  return '';
}

async function recordUsage(
  options: AiInteractionOptions,
  durationMs: number,
  outputChars: number,
  success: boolean,
): Promise<void> {
  const inputChars = JSON.stringify(options.input ?? '').length;
  try {
    await withActor(options.actor.id, async (tx) => {
      await tx.query(
        `INSERT INTO public.ai_usage_events
           (profile_id, material_id, operation, model, input_chars, output_chars,
            duration_ms, success)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          options.actor.id,
          options.materialId ?? null,
          options.operation,
          env.aiModel,
          inputChars,
          outputChars,
          durationMs,
          success,
        ],
      );
    });
  } catch (error) {
    // Usage accounting must never break the answer the learner is waiting for.
    logServerError(error, { event: 'ai_usage_record_failed', operation: options.operation });
  }
}

async function runOnce(options: AiInteractionOptions): Promise<AiInteractionResult> {
  const started = Date.now();
  const json = Boolean(options.responseSchema);

  try {
    const baseBody: Record<string, unknown> = {
      model: env.aiModel,
      messages: buildMessages(options),
      stream: false,
    };

    let response = await postChat(
      json ? { ...baseBody, response_format: { type: 'json_object' } } : baseBody,
    );

    // Some compatible providers reject `response_format`; the prompts already
    // demand JSON and the callers validate it, so retry once without it.
    if (!response.ok && response.status === 400 && json) {
      response = await postChat(baseBody);
    }

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 300);
      throw new Error(
        `AI request failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
      );
    }

    const payload = (await response.json().catch(() => null)) as unknown;
    const text = extractText(payload);
    if (!text) {
      throw new Error('AI provider returned empty output.');
    }

    const result: AiInteractionResult = { text, durationMs: Date.now() - started };
    await recordUsage(options, result.durationMs, text.length, true);
    return result;
  } catch (error) {
    await recordUsage(options, Date.now() - started, 0, false);
    throw error;
  }
}

/**
 * Run one AI request against the configured provider.
 *
 * Provider failures are surfaced as a generic "temporarily unavailable"
 * error (details are logged, never returned), while actionable client
 * errors — an unsupported file type, a timeout — keep their specific
 * message.
 *
 * `dedupeKey` identifies the logical request. Two identical calls that
 * arrive at the same time share one API request instead of billing twice.
 */
export async function runAiInteraction(
  options: AiInteractionOptions,
  dedupeKey?: string,
): Promise<AiInteractionResult> {
  const execute = async (): Promise<AiInteractionResult> => {
    if (!aiConfigured()) {
      throw serviceUnavailable(AI_NOT_CONFIGURED_MESSAGE);
    }
    try {
      return await runOnce(options);
    } catch (error) {
      if (isAppError(error)) throw error;
      logServerError(error, { event: 'ai_failed', operation: options.operation });
      throw serviceUnavailable('The AI Study Assistant is temporarily unavailable. Please try again.');
    }
  };

  if (!dedupeKey) return execute();

  const existing = inflight.get(dedupeKey);
  if (existing) return existing;

  const promise = execute().finally(() => {
    inflight.delete(dedupeKey);
  });
  inflight.set(dedupeKey, promise);
  return promise;
}

/** Parse and validate the JSON object the provider returned. */
/**
 * Best-effort JSON extraction for free-tier models that wrap replies in
 * markdown fences or add a sentence of commentary around the payload.
 * Returns the text unchanged when it already parses as JSON.
 */
function extractJsonCandidate(text: string): string {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    JSON.parse(trimmed);
    return trimmed;
  } catch {
    const start = Math.min(
      ...[trimmed.indexOf('{'), trimmed.indexOf('[')].filter((i) => i >= 0),
    );
    const end = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'));
    return Number.isFinite(start) && end > start ? trimmed.slice(start, end + 1) : trimmed;
  }
}

const STRUCTURED_REPAIR_SUFFIX =
  '\n\nIMPORTANT: A previous attempt returned a response that could not be used. ' +
  'Reply with ONLY valid JSON matching the requested schema — no markdown fences, ' +
  'no commentary before or after the JSON.';

/**
 * Run a structured (JSON) interaction and parse the reply, retrying once
 * with a repair instruction when the model returns unreadable or
 * schema-invalid output. Free-tier gateway models frequently drift from
 * strict JSON; one guided retry fixes most cases. Transport failures and
 * timeouts are NOT retried here (they already surface as unavailable).
 */
export async function runAiStructured<T>(
  options: AiInteractionOptions,
  dedupeKey: string | undefined,
  parse: (value: unknown) => T,
): Promise<T> {
  const first = await runAiInteraction(options, dedupeKey);
  try {
    return parseStructuredOutput(first, parse);
  } catch (error) {
    const retryable =
      isAppError(error) &&
      error.status === 503 &&
      /unreadable|incomplete|did not return any output/.test(error.message);
    if (!retryable) throw error;

    const second = await runAiInteraction(
      {
        ...options,
        systemInstruction: `${options.systemInstruction}${STRUCTURED_REPAIR_SUFFIX}`,
      },
      dedupeKey ? `${dedupeKey}:repair` : undefined,
    );
    return parseStructuredOutput(second, parse);
  }
}

export function parseStructuredOutput<T>(
  result: AiInteractionResult,
  parse: (value: unknown) => T,
): T {
  if (!result.text) {
    throw serviceUnavailable('The AI Study Assistant did not return any output. Please try again.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonCandidate(result.text));
  } catch {
    throw serviceUnavailable(
      'The AI Study Assistant returned an unreadable response. Please try again.',
    );
  }

  try {
    return parse(parsed);
  } catch {
    throw serviceUnavailable(
      'The AI Study Assistant returned an incomplete response. Please try again.',
    );
  }
}
