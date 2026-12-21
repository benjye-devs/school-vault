/**
 * AI provider fallback tests.
 *
 * Gemini stays primary. When it cannot serve a request (throws, or is not
 * configured at all) and an OpenAI-compatible fallback is configured via
 * AI_FALLBACK_*, the shared facade retries once against that endpoint.
 * Media the fallback cannot represent (video/document blocks) and Gemini
 * interaction chains stay on the primary provider.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '@/lib/types';
import { withOwner } from '@/server/db/client';
import { clearDatabase, createTestDatabase, registerTestStudent, signIn } from './helpers';

const { createInteractionMock } = vi.hoisted(() => ({
  createInteractionMock: vi.fn(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: class MockGoogleGenAI {
    interactions = { create: createInteractionMock };
  },
}));

import {
  aiConfigured,
  geminiConfigured,
  runGeminiInteraction,
} from '@/server/ai/gemini';

const PASSWORD = 'password123';

function chatResponse(text: string, status = 200): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: text } }] }),
    { status, headers: { 'Content-Type': 'application/json' } },
  );
}

function setEnv(vars: Record<string, string | undefined>): void {
  for (const key of [
    'GEMINI_API_KEY',
    'GEMINI_MODEL',
    'AI_FALLBACK_API_KEY',
    'AI_FALLBACK_BASE_URL',
    'AI_FALLBACK_MODEL',
  ]) {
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

describe('AI provider fallback (Gemini primary, OpenAI-compatible fallback)', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    vi.clearAllMocks();
    setEnv({
      GEMINI_API_KEY: 'test-gemini-key',
      GEMINI_MODEL: 'test-gemini-model',
      AI_FALLBACK_API_KEY: 'test-fallback-key',
      AI_FALLBACK_BASE_URL: 'https://fallback.example',
      AI_FALLBACK_MODEL: 'test-fallback-model',
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setEnv({
      GEMINI_API_KEY: undefined,
      GEMINI_MODEL: undefined,
      AI_FALLBACK_API_KEY: undefined,
      AI_FALLBACK_BASE_URL: undefined,
      AI_FALLBACK_MODEL: undefined,
    });
  });

  it('configuration flags reflect which providers are set', () => {
    expect(geminiConfigured()).toBe(true);
    expect(aiConfigured()).toBe(true);

    setEnv({ GEMINI_API_KEY: undefined });
    expect(geminiConfigured()).toBe(false);
    expect(aiConfigured()).toBe(true);

    setEnv({ AI_FALLBACK_API_KEY: undefined });
    expect(aiConfigured()).toBe(false);
  });

  it('uses Gemini when it succeeds and never calls the fallback', async () => {
    const actor = await fixture();
    createInteractionMock.mockResolvedValue({ id: 'g1', output_text: '{"ok":true}' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await runGeminiInteraction({
      actor,
      operation: 'test_primary',
      systemInstruction: 'Return JSON.',
      input: [{ type: 'text', text: 'hello' }],
      responseSchema: { type: 'object' },
    });

    expect(result.text).toBe('{"ok":true}');
    expect(result.interactionId).toBe('g1');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to the compatible endpoint when Gemini fails', async () => {
    const actor = await fixture();
    createInteractionMock.mockRejectedValue(new Error('quota exhausted'));
    const fetchMock = vi.fn(async () => chatResponse('{"ok":"fallback"}'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await runGeminiInteraction({
      actor,
      operation: 'test_fallback',
      systemInstruction: 'Return JSON.',
      input: [{ type: 'text', text: 'hello' }],
      responseSchema: { type: 'object' },
    });

    expect(result.text).toBe('{"ok":"fallback"}');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://fallback.example/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-fallback-key');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.model).toBe('test-fallback-model');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages).toEqual([
      { role: 'system', content: 'Return JSON.' },
      { role: 'user', content: [{ type: 'text', text: 'hello' }] },
    ]);
  });

  it('uses the fallback directly when Gemini is not configured', async () => {
    const actor = await fixture();
    setEnv({ GEMINI_API_KEY: undefined });
    const fetchMock = vi.fn(async () => chatResponse('plain answer'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await runGeminiInteraction({
      actor,
      operation: 'test_fallback_only',
      systemInstruction: 'Answer.',
      input: 'question',
    });

    expect(result.text).toBe('plain answer');
    expect(result.interactionId).toBe('');
    expect(createInteractionMock).not.toHaveBeenCalled();
  });

  it('retries without response_format when the provider rejects it', async () => {
    const actor = await fixture();
    createInteractionMock.mockRejectedValue(new Error('gemini down'));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('bad response_format', { status: 400 }))
      .mockResolvedValueOnce(chatResponse('{"ok":2}'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await runGeminiInteraction({
      actor,
      operation: 'test_retry',
      systemInstruction: 'Return JSON.',
      input: [{ type: 'text', text: 'hello' }],
      responseSchema: { type: 'object' },
    });

    expect(result.text).toBe('{"ok":2}');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondInit = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    const secondBody = JSON.parse(String(secondInit[1].body)) as Record<string, unknown>;
    expect(secondBody.response_format).toBeUndefined();
  });

  it('rejects with the unavailable error and records both attempts when both providers fail', async () => {
    const actor = await fixture();
    createInteractionMock.mockRejectedValue(new Error('gemini down'));
    const fetchMock = vi.fn(async () => new Response('server error', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      runGeminiInteraction({
        actor,
        operation: 'test_both_fail',
        systemInstruction: 'Return JSON.',
        input: [{ type: 'text', text: 'hello' }],
      }),
    ).rejects.toThrow('temporarily unavailable');

    const rows = await withOwner(async (tx) => {
      const res = await tx.query<{ model: string; success: boolean; operation: string }>(
        `SELECT model, success, operation FROM public.ai_usage_events
          WHERE operation = 'test_both_fail' ORDER BY created_at ASC, model ASC`,
      );
      return res.rows;
    });
    expect(rows.map((r) => [r.model, r.success])).toEqual([
      ['test-gemini-model', false],
      ['test-fallback-model', false],
    ]);
  });

  it('does not fall back for video/document media inputs', async () => {
    const actor = await fixture();
    createInteractionMock.mockRejectedValue(new Error('gemini down'));
    const fetchMock = vi.fn(async () => chatResponse('should not be used'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      runGeminiInteraction({
        actor,
        operation: 'test_media',
        systemInstruction: 'Describe.',
        input: [{ type: 'video', data: 'AAAA', mime_type: 'video/mp4' }],
      }),
    ).rejects.toThrow('temporarily unavailable');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not fall back when continuing a Gemini interaction', async () => {
    const actor = await fixture();
    createInteractionMock.mockRejectedValue(new Error('gemini down'));
    const fetchMock = vi.fn(async () => chatResponse('should not be used'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      runGeminiInteraction({
        actor,
        operation: 'test_followup',
        systemInstruction: 'Answer.',
        input: 'follow-up question',
        previousInteractionId: 'interaction-123',
      }),
    ).rejects.toThrow('temporarily unavailable');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still reports not-configured when neither provider is set', async () => {
    const actor = await fixture();
    setEnv({ GEMINI_API_KEY: undefined, AI_FALLBACK_API_KEY: undefined });

    await expect(
      runGeminiInteraction({
        actor,
        operation: 'test_unconfigured',
        systemInstruction: 'Answer.',
        input: [{ type: 'text', text: 'hello' }],
      }),
    ).rejects.toThrow(/GEMINI_API_KEY/);
  });
});
