/**
 * Real `@google/genai` SDK contract tests (unmocked).
 *
 * Verifies that constructing `GoogleGenAI` with `httpOptions: { apiVersion: 'v1beta' }`
 * configures the real SDK client to target `v1beta`, and optionally runs a minimal
 * live `interactions.create` smoke test when `RUN_LIVE_GEMINI_TESTS=1` and
 * `GEMINI_API_KEY` are present in the environment.
 */
import { GoogleGenAI } from '@google/genai';
import { describe, expect, it } from 'vitest';

const runLive = process.env.RUN_LIVE_GEMINI_TESTS === '1' && Boolean(process.env.GEMINI_API_KEY);

class InspectableGoogleGenAI extends GoogleGenAI {
  getEffectiveApiVersion(): string | undefined {
    return this.apiClient.getApiVersion();
  }
}

describe('@google/genai SDK v1beta configuration', () => {
  it('defaults to v1 when httpOptions.apiVersion is omitted', () => {
    const defaultClient = new InspectableGoogleGenAI({ apiKey: 'test-key-not-sent' });
    expect(defaultClient.getEffectiveApiVersion()).toBe('v1');
  });

  it('targets v1beta when httpOptions.apiVersion is explicitly set', () => {
    const betaClient = new InspectableGoogleGenAI({
      apiKey: 'test-key-not-sent',
      httpOptions: { apiVersion: 'v1beta' },
    });
    expect(betaClient.getEffectiveApiVersion()).toBe('v1beta');
  });

  it.skipIf(!runLive)(
    'executes a minimal v1beta interactions.create request with structured JSON output',
    async () => {
      const client = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: { apiVersion: 'v1beta' },
      });

      const interaction = await client.interactions.create({
        model: process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
        system_instruction: 'Return JSON only.',
        store: false,
        input: [
          {
            type: 'text',
            text: '[Page 1]\nBig-O notation describes the asymptotic upper bound of an algorithm.',
          },
        ] as never,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
            },
            required: ['summary'],
          },
        },
      });

      expect(interaction.output_text).toBeTruthy();
      const parsed = JSON.parse(interaction.output_text as string) as { summary?: unknown };
      expect(typeof parsed.summary).toBe('string');
      expect((parsed.summary as string).length).toBeGreaterThan(0);
    },
    90_000,
  );
});
