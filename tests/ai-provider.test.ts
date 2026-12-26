/**
 * AI provider tests.
 *
 * The shared client (`src/server/ai/provider.ts`) is the only AI boundary:
 * an OpenAI-compatible chat-completions endpoint configured by `AI_*` env
 * vars (defaulting to Arena). These tests stub the global `fetch`, so no
 * network request is made and every request is inspectable.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '@/lib/types';
import { withOwner } from '@/server/db/client';
import { clearDatabase, createTestDatabase, registerTestStudent, signIn } from './helpers';
import {
  aiConfigured,
  parseStructuredOutput,
  runAiInteraction,
  runAiStructured,
} from '@/server/ai/provider';

const PASSWORD = 'password123';

const ENV_KEYS = [
  'AI_API_KEY',
  'AI_BASE_URL',
  'AI_MODEL',
  'AI_TIMEOUT_MS',
  'AI_FALLBACK_API_KEY',
  'AI_FALLBACK_BASE_URL',
  'AI_FALLBACK_MODEL',
] as const;

function chatResponse(text: string, status = 200): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: text } }] }),
    { status, headers: { 'Content-Type': 'application/json' } },
  );
}

function setEnv(vars: Record<string, string | undefined>): void {
  for (const key of ENV_KEYS) {
    if (key in vars) {
      if (vars[key] === undefined) delete process.env[key];
      else process.env[key] = vars[key] as string;
    }
  }
}

async function fixture(): Promise<Actor> {
  await registerTestStudent({
    indexNumber: 'AI/STUDENT',
    password: PASSWORD,
    displayName: 'AI Student',
  });
  return signIn('AI/STUDENT', PASSWORD);
}

async function usageRows(operation: string) {
  return withOwner(async (tx) => {
    const res = await tx.query<{ model: string; success: boolean }>(
      `SELECT model, success FROM public.ai_usage_events
        WHERE operation = $1 ORDER BY created_at ASC, model ASC`,
      [operation],
    );
    return res.rows;
  });
}

describe('AI provider (OpenAI-compatible, Arena by default)', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    vi.clearAllMocks();
    setEnv({
      AI_API_KEY: 'test-ai-key',
      AI_BASE_URL: undefined,
      AI_MODEL: undefined,
      AI_TIMEOUT_MS: undefined,
      AI_FALLBACK_API_KEY: undefined,
      AI_FALLBACK_BASE_URL: undefined,
      AI_FALLBACK_MODEL: undefined,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setEnv({
      AI_API_KEY: undefined,
      AI_BASE_URL: undefined,
      AI_MODEL: undefined,
      AI_TIMEOUT_MS: undefined,
      AI_FALLBACK_API_KEY: undefined,
      AI_FALLBACK_BASE_URL: undefined,
      AI_FALLBACK_MODEL: undefined,
    });
  });

  it('reports configured only when an API key is present (AI_API_KEY or legacy alias)', () => {
    expect(aiConfigured()).toBe(true);

    setEnv({ AI_API_KEY: undefined });
    expect(aiConfigured()).toBe(false);

    setEnv({ AI_FALLBACK_API_KEY: 'legacy-key' });
    expect(aiConfigured()).toBe(true);
  });

  it('posts to the default Arena endpoint with the bearer key and default model', async () => {
    const actor = await fixture();
    const fetchMock = vi.fn(async () => chatResponse('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await runAiInteraction({
      actor,
      operation: 'test_ok',
      systemInstruction: 'Return JSON.',
      input: [{ type: 'text', text: 'hello' }],
      responseSchema: { type: 'object' },
    });

    expect(result.text).toBe('{"ok":true}');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.arena.ai/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-ai-key');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.model).toBe('arena-auto');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages).toEqual([
      { role: 'system', content: 'Return JSON.' },
      { role: 'user', content: [{ type: 'text', text: 'hello' }] },
    ]);

    expect(await usageRows('test_ok')).toEqual([{ model: 'arena-auto', success: true }]);
  });

  it('honours AI_BASE_URL / AI_MODEL and the legacy AI_FALLBACK_* aliases', async () => {
    const actor = await fixture();
    setEnv({
      AI_API_KEY: undefined,
      AI_FALLBACK_API_KEY: 'legacy-key',
      AI_FALLBACK_BASE_URL: 'https://legacy.example/v1/',
      AI_FALLBACK_MODEL: 'legacy-model',
    });
    const fetchMock = vi.fn(async () => chatResponse('plain answer'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await runAiInteraction({
      actor,
      operation: 'test_legacy',
      systemInstruction: 'Answer.',
      input: 'question',
    });

    expect(result.text).toBe('plain answer');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://legacy.example/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer legacy-key');
    expect(JSON.parse(String(init.body)).model).toBe('legacy-model');
  });

  it('sends conversation history as ordered messages', async () => {
    const actor = await fixture();
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => chatResponse('second answer'));
    vi.stubGlobal('fetch', fetchMock);

    await runAiInteraction({
      actor,
      operation: 'test_history',
      systemInstruction: 'Answer questions.',
      history: [
        { role: 'user', content: 'What is Big-O?' },
        { role: 'assistant', content: 'Big-O is an upper bound.' },
      ],
      input: 'Give me an example.',
    });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ role: string; content: unknown }>;
    };
    expect(body.messages).toEqual([
      { role: 'system', content: 'Answer questions.' },
      { role: 'user', content: 'What is Big-O?' },
      { role: 'assistant', content: 'Big-O is an upper bound.' },
      { role: 'user', content: 'Give me an example.' },
    ]);
  });

  it('translates image blocks into image_url data URIs', async () => {
    const actor = await fixture();
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => chatResponse('a timetable'));
    vi.stubGlobal('fetch', fetchMock);

    await runAiInteraction({
      actor,
      operation: 'test_image',
      systemInstruction: 'Describe the image.',
      input: [
        { type: 'image', data: 'AAAA', mime_type: 'image/png' },
        { type: 'text', text: 'What classes are on Monday?' },
      ],
    });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ role: string; content: unknown }>;
    };
    expect(body.messages[1].content).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      { type: 'text', text: 'What classes are on Monday?' },
    ]);
  });

  it('rejects document blocks with an actionable error and no HTTP call', async () => {
    const actor = await fixture();
    const fetchMock = vi.fn(async () => chatResponse('should not be used'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      runAiInteraction({
        actor,
        operation: 'test_document',
        systemInstruction: 'Summarise.',
        input: [{ type: 'document', data: 'AAAA', mime_type: 'application/pdf' }],
      }),
    ).rejects.toThrow(/cannot read this file directly/i);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await usageRows('test_document')).toEqual([{ model: 'arena-auto', success: false }]);
  });

  it('rejects video blocks with an actionable error and no HTTP call', async () => {
    const actor = await fixture();
    const fetchMock = vi.fn(async () => chatResponse('should not be used'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      runAiInteraction({
        actor,
        operation: 'test_video',
        systemInstruction: 'Describe.',
        input: [{ type: 'video', data: 'AAAA', mime_type: 'video/mp4' }],
      }),
    ).rejects.toThrow(/cannot read videos directly/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retries without response_format when the provider rejects it', async () => {
    const actor = await fixture();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('bad response_format', { status: 400 }))
      .mockResolvedValueOnce(chatResponse('{"ok":2}'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await runAiInteraction({
      actor,
      operation: 'test_retry',
      systemInstruction: 'Return JSON.',
      input: [{ type: 'text', text: 'hello' }],
      responseSchema: { type: 'object' },
    });

    expect(result.text).toBe('{"ok":2}');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1][1].body)) as Record<string, unknown>;
    expect(secondBody.response_format).toBeUndefined();
  });

  it('turns provider HTTP failures into a generic unavailable error and records failed usage', async () => {
    const actor = await fixture();
    setEnv({ AI_MODEL: 'test-model' });
    const fetchMock = vi.fn(async () => new Response('boom: secret detail', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      runAiInteraction({
        actor,
        operation: 'test_http_fail',
        systemInstruction: 'Answer.',
        input: [{ type: 'text', text: 'hello' }],
      }),
    ).rejects.toThrow(/temporarily unavailable/);

    expect(await usageRows('test_http_fail')).toEqual([{ model: 'test-model', success: false }]);
  });

  it('still reports not-configured when no API key is set', async () => {
    const actor = await fixture();
    setEnv({ AI_API_KEY: undefined });
    const fetchMock = vi.fn(async () => chatResponse('unused'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      runAiInteraction({
        actor,
        operation: 'test_unconfigured',
        systemInstruction: 'Answer.',
        input: [{ type: 'text', text: 'hello' }],
      }),
    ).rejects.toThrow(/AI_API_KEY/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('collapses concurrent identical requests behind one dedupe key', async () => {
    const actor = await fixture();
    const fetchMock = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return chatResponse('shared answer');
    });
    vi.stubGlobal('fetch', fetchMock);

    const options = {
      actor,
      operation: 'test_dedupe',
      systemInstruction: 'Answer.',
      input: 'question',
    };
    const [first, second] = await Promise.all([
      runAiInteraction(options, 'dedupe-1'),
      runAiInteraction(options, 'dedupe-1'),
    ]);

    expect(first.text).toBe('shared answer');
    expect(second.text).toBe('shared answer');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('parses structured output and rejects malformed replies safely', () => {
    expect(
      parseStructuredOutput({ text: '{"n":1}', durationMs: 1 }, (value) => value as { n: number }),
    ).toEqual({ n: 1 });
    expect(() =>
      parseStructuredOutput({ text: 'not json', durationMs: 1 }, (value) => value),
    ).toThrow(/unreadable/i);
    expect(() =>
      parseStructuredOutput({ text: '', durationMs: 1 }, (value) => value),
    ).toThrow(/did not return any output/i);
  });

  it('extracts JSON wrapped in markdown fences or surrounding prose', () => {
    const parse = (value: unknown) => value as { n: number };
    expect(
      parseStructuredOutput({ text: '```json\n{"n":2}\n```', durationMs: 1 }, parse),
    ).toEqual({ n: 2 });
    expect(
      parseStructuredOutput({ text: 'Here is the result: {"n":3} — done', durationMs: 1 }, parse),
    ).toEqual({ n: 3 });
  });

  it('retries once with a repair instruction when the reply misses the schema', async () => {
    const actor = await fixture();
    const replies = ['{"wrong":true}', '{"n":7}'];
    const fetchMock = vi.fn(async () => chatResponse(replies.shift() ?? '{"n":7}'));
    vi.stubGlobal('fetch', fetchMock);

    const parsed = await runAiStructured(
      {
        actor,
        operation: 'test_repair',
        systemInstruction: 'Return JSON with a numeric n.',
        input: [{ type: 'text', text: 'give me n' }],
        responseSchema: { type: 'object' },
      },
      undefined,
      (value) => {
        const n = (value as { n?: unknown }).n;
        if (typeof n !== 'number') throw new Error('missing n');
        return { n };
      },
    );

    expect(parsed).toEqual({ n: 7 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondInit = (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1];
    const secondBody = JSON.parse(String(secondInit.body)) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(secondBody.messages[0].content).toContain('previous attempt');
  });
});
