/**
 * Shared fake for the AI provider's HTTP boundary.
 *
 * The production client (`src/server/ai/provider.ts`) talks to an
 * OpenAI-compatible chat-completions endpoint with plain `fetch`. Tests
 * stub the global `fetch` with `aiFetchMock`, queue canned completions with
 * `queueAiResponse` / `queueAiError`, and inspect the recorded requests with
 * `aiRequestAt` / `aiUserTextAt` / `aiSystemTextAt`. No network is touched.
 */
import { vi } from 'vitest';

export interface AiRequestRecord {
  url: string;
  init: RequestInit;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

const queue: Array<string | Error> = [];
let defaultResponse: string | null = null;

/** Every request the provider has made since the last reset, in order. */
export const aiRequests: AiRequestRecord[] = [];

export const aiFetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
  let body: unknown = null;
  if (typeof init?.body === 'string') {
    try {
      body = JSON.parse(init.body);
    } catch {
      body = null;
    }
  }
  aiRequests.push({ url: String(url), init: init ?? {}, body });

  const next = queue.shift();
  if (next instanceof Error) throw next;
  const text = next ?? defaultResponse;
  if (text === null) {
    throw new Error('AI fetch mock: no queued response (test forgot to queue one)');
  }
  return new Response(
    JSON.stringify({ choices: [{ message: { content: text } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
});

/** Point the global `fetch` at the mock. Call once per test file. */
export function installAiFetchMock(): void {
  vi.stubGlobal('fetch', aiFetchMock);
}

/** Clear queued responses, recorded requests and the default response. */
export function resetAiMock(): void {
  queue.length = 0;
  defaultResponse = null;
  aiRequests.length = 0;
  aiFetchMock.mockClear();
}

/** Queue one successful completion returning `text` as the reply. */
export function queueAiResponse(text: string): void {
  queue.push(text);
}

/** Queue one completion that fails with a thrown network-style error. */
export function queueAiError(error: Error): void {
  queue.push(error);
}

/** Set the fallback reply used when the queue is empty. */
export function setAiDefaultResponse(text: string): void {
  defaultResponse = text;
}

export function aiRequestAt(index: number): AiRequestRecord {
  const record = aiRequests[index];
  if (!record) throw new Error(`AI fetch mock: no request recorded at index ${index}`);
  return record;
}

function messageText(message: unknown): string {
  if (!message || typeof message !== 'object') return '';
  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        const shape = part as { type?: unknown; text?: unknown };
        return shape?.type === 'text' && typeof shape.text === 'string' ? shape.text : '';
      })
      .join('\n');
  }
  return '';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function messagesOf(record: AiRequestRecord): any[] {
  const messages = record.body?.messages;
  return Array.isArray(messages) ? messages : [];
}

/** Flattened text of every user message in request `index`. */
export function aiUserTextAt(index: number): string {
  return messagesOf(aiRequestAt(index))
    .filter((m) => m?.role === 'user')
    .map(messageText)
    .join('\n');
}

/** Flattened text of the system message in request `index`. */
export function aiSystemTextAt(index: number): string {
  return messagesOf(aiRequestAt(index))
    .filter((m) => m?.role === 'system')
    .map(messageText)
    .join('\n');
}
