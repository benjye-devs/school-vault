/**
 * OpenAI-compatible fallback client for the AI study features.
 *
 * Gemini is the primary provider (see `./gemini`). When it cannot serve a
 * request — no API key, quota exhausted, timeout or provider error — the
 * shared facade retries once against any OpenAI-compatible
 * chat-completions endpoint configured by `AI_FALLBACK_*` env vars. The
 * same code path serves OpenAI, DeepSeek, Groq, Together, OpenRouter,
 * Ollama and similar gateways; only base URL, key and model differ.
 *
 * Implemented with plain `fetch` (no extra SDK dependency): the request
 * shape is the de-facto standard `POST /v1/chat/completions`.
 *
 * Media limits: text and image blocks translate directly (images become
 * `image_url` data URIs). Video and document blocks have no portable
 * equivalent, so callers must check `fallbackSupportsInput` first and keep
 * those requests on the primary provider.
 */
import { env } from '@/lib/env';
import { serviceUnavailable } from '@/server/errors';

export interface CompatibleChatRequest {
  systemInstruction: string;
  input: unknown;
  /** Ask the provider for a JSON-only reply (structured-output requests). */
  json: boolean;
}

export interface CompatibleChatResult {
  text: string;
}

/** Raised when an input cannot be expressed for the fallback provider. */
export class FallbackUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FallbackUnsupportedError';
  }
}

export function fallbackConfigured(): boolean {
  return Boolean(env.aiFallbackApiKey);
}

type MediaBlockShape = { type?: unknown; data?: unknown; mime_type?: unknown; text?: unknown };

/**
 * Whether the fallback provider can represent this input. Text and images
 * translate; video/document blocks (e.g. a scanned PDF sent as a document
 * block) stay Gemini-only.
 */
export function fallbackSupportsInput(input: unknown): boolean {
  if (typeof input === 'string') return true;
  if (!Array.isArray(input)) return true;
  for (const block of input as MediaBlockShape[]) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'video' || block.type === 'document') return false;
  }
  return true;
}

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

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
      throw new FallbackUnsupportedError(
        `The fallback AI provider cannot accept ${block.type} input.`,
      );
    } else if (typeof block.text === 'string') {
      parts.push({ type: 'text', text: block.text });
    }
  }
  return parts;
}

function chatCompletionsUrl(): string {
  const base = env.aiFallbackBaseUrl.replace(/\/+$/, '');
  const versioned = base.endsWith('/v1') ? base : `${base}/v1`;
  return `${versioned}/chat/completions`;
}

async function postChat(body: Record<string, unknown>): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.aiFallbackTimeoutMs);
  try {
    return await fetch(chatCompletionsUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.aiFallbackApiKey}`,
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

/**
 * Run one chat-completion request against the configured fallback provider.
 * Throws `FallbackUnsupportedError` for inputs it cannot represent and
 * `serviceUnavailable` for timeouts, so the facade can decide whether to
 * surface the primary provider's error instead.
 */
export async function runCompatibleChat(
  request: CompatibleChatRequest,
): Promise<CompatibleChatResult> {
  const apiKey = env.aiFallbackApiKey;
  if (!apiKey) {
    throw new FallbackUnsupportedError('AI fallback provider is not configured.');
  }

  const messages = [
    ...(request.systemInstruction
      ? [{ role: 'system', content: request.systemInstruction }]
      : []),
    { role: 'user', content: toContent(request.input) },
  ];

  const baseBody: Record<string, unknown> = {
    model: env.aiFallbackModel,
    messages,
    stream: false,
  };

  let response = await postChat(
    request.json ? { ...baseBody, response_format: { type: 'json_object' } } : baseBody,
  );

  // Some compatible providers reject `response_format`; the prompts already
  // demand JSON and the callers validate it, so retry once without it.
  if (!response.ok && response.status === 400 && request.json) {
    response = await postChat(baseBody);
  }

  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 300);
    throw new Error(
      `AI fallback request failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
    );
  }

  const payload = (await response.json().catch(() => null)) as unknown;
  const text = extractText(payload);
  if (!text) {
    throw new Error('AI fallback provider returned empty output.');
  }
  return { text };
}
