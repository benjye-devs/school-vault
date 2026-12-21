/**
 * Shared AI client facade for the learning system.
 *
 * Gemini is the primary provider and there is deliberately only one place
 * that constructs `GoogleGenAI`. Every feature calls through here so API
 * keys stay server-side, every request has the same timeout, duplicate
 * concurrent work is collapsed, and usage is recorded without ever leaking
 * a key or the lecture text into logs. When Gemini cannot serve a request
 * and an OpenAI-compatible fallback is configured (`AI_FALLBACK_*`), the
 * request is retried once there — see `./openai-compatible`.
 */
import { GoogleGenAI } from '@google/genai';
import { env } from '@/lib/env';
import type { Actor } from '@/lib/types';
import { isAppError, serviceUnavailable } from '@/server/errors';
import { logServerError } from '@/server/logging';
import { withActor } from '@/server/db/client';
import {
  fallbackConfigured,
  fallbackSupportsInput,
  runCompatibleChat,
} from '@/server/ai/openai-compatible';

export type GeminiMediaBlock =
  | { type: 'image'; data: string; mime_type: string }
  | { type: 'video'; data: string; mime_type: string }
  | { type: 'document'; data: string; mime_type: string };

export type GeminiInput = Array<GeminiMediaBlock | { type: 'text'; text: string }>;

export interface GeminiInteractionOptions {
  actor: Actor;
  materialId?: string;
  operation: string;
  systemInstruction: string;
  input: unknown;
  responseSchema?: unknown;
  store?: boolean;
  previousInteractionId?: string;
}

export interface GeminiInteractionResult {
  text: string;
  interactionId: string;
  durationMs: number;
}

/** Collapse concurrent identical work in this server instance. */
const inflight = new Map<string, Promise<GeminiInteractionResult>>();

export function geminiConfigured(): boolean {
  return Boolean(env.geminiApiKey);
}

/** Whether either AI provider (Gemini primary or compatible fallback) is set. */
export function aiConfigured(): boolean {
  return geminiConfigured() || fallbackConfigured();
}

function client(): GoogleGenAI {
  const apiKey = env.geminiApiKey;
  if (!apiKey) {
    throw serviceUnavailable(
      'The AI Study Assistant is not configured yet. Ask an administrator to set GEMINI_API_KEY or AI_FALLBACK_API_KEY on the server.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: 'v1beta' },
  });
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        serviceUnavailable(
          'The AI Study Assistant took too long to respond. Please try again in a moment.',
        ),
      );
    }, milliseconds);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function recordUsage(
  options: GeminiInteractionOptions,
  durationMs: number,
  outputChars: number,
  success: boolean,
  model: string = env.geminiModel,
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
          model,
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

async function runPrimary(options: GeminiInteractionOptions): Promise<GeminiInteractionResult> {
  const started = Date.now();
  let outputChars = 0;

  try {
    const interaction = await withTimeout(
      client().interactions.create({
        model: env.geminiModel,
        system_instruction: options.systemInstruction,
        store: options.store ?? false,
        input: options.input as never,
        ...(options.responseSchema
          ? {
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: options.responseSchema,
              },
            }
          : {}),
        ...(options.previousInteractionId
          ? { previous_interaction_id: options.previousInteractionId }
          : {}),
      }),
      env.geminiTimeoutMs,
    );

    const text = interaction.output_text?.trim() ?? '';
    outputChars = text.length;
    const result: GeminiInteractionResult = {
      text,
      interactionId: interaction.id ?? '',
      durationMs: Date.now() - started,
    };
    await recordUsage(options, result.durationMs, outputChars, true);
    return result;
  } catch (error) {
    await recordUsage(options, Date.now() - started, outputChars, false);
    throw error;
  }
}

/**
 * Run one AI request: Gemini first, then — when an OpenAI-compatible
 * fallback provider is configured — one automatic retry there.
 *
 * The fallback is skipped when the input cannot be translated (video or
 * document blocks) or when the request continues a Gemini interaction
 * chain (the previous conversation lives server-side in Gemini, so a
 * stateless retry would answer without its context). If the primary
 * produced empty output the empty result is preserved for the caller
 * when no fallback serves the request, keeping the previous behaviour.
 */
async function run(options: GeminiInteractionOptions): Promise<GeminiInteractionResult> {
  const started = Date.now();
  let primaryError: unknown = null;
  let emptyPrimaryResult: GeminiInteractionResult | null = null;

  if (geminiConfigured()) {
    try {
      const result = await runPrimary(options);
      if (result.text) return result;
      emptyPrimaryResult = result;
    } catch (error) {
      primaryError = error;
    }
  } else {
    primaryError = serviceUnavailable(
      'The AI Study Assistant is not configured yet. Ask an administrator to set GEMINI_API_KEY or AI_FALLBACK_API_KEY on the server.',
    );
  }

  const canFallBack =
    fallbackConfigured() &&
    !options.previousInteractionId &&
    fallbackSupportsInput(options.input);

  if (canFallBack) {
    try {
      const fallback = await runCompatibleChat({
        systemInstruction: options.systemInstruction,
        input: options.input,
        json: Boolean(options.responseSchema),
      });
      const result: GeminiInteractionResult = {
        text: fallback.text,
        interactionId: '',
        durationMs: Date.now() - started,
      };
      await recordUsage(options, result.durationMs, fallback.text.length, true, env.aiFallbackModel);
      return result;
    } catch (error) {
      await recordUsage(options, Date.now() - started, 0, false, env.aiFallbackModel);
      logServerError(error, { event: 'ai_fallback_failed', operation: options.operation });
    }
  }

  if (emptyPrimaryResult) return emptyPrimaryResult;
  if (isAppError(primaryError)) throw primaryError;
  logServerError(primaryError, { event: 'ai_gemini_failed', operation: options.operation });
  throw serviceUnavailable('The AI Study Assistant is temporarily unavailable. Please try again.');
}

/**
 * Run one Gemini interaction.
 *
 * `dedupeKey` identifies the logical request. Two identical calls that arrive
 * at the same time share one API request instead of billing twice.
 */
export async function runGeminiInteraction(
  options: GeminiInteractionOptions,
  dedupeKey?: string,
): Promise<GeminiInteractionResult> {
  if (!dedupeKey) return run(options);

  const existing = inflight.get(dedupeKey);
  if (existing) return existing;

  const promise = run(options).finally(() => {
    inflight.delete(dedupeKey);
  });
  inflight.set(dedupeKey, promise);
  return promise;
}

/** Parse and validate the JSON object Gemini returned. */
export function parseStructuredOutput<T>(
  result: GeminiInteractionResult,
  parse: (value: unknown) => T,
): T {
  if (!result.text) {
    throw serviceUnavailable('The AI Study Assistant did not return any output. Please try again.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(result.text);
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
