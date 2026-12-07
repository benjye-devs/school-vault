/**
 * Shared Gemini Interactions client for the learning system.
 *
 * There is deliberately only one place that constructs `GoogleGenAI`. Every
 * feature calls through here so the API key stays server-side, every request
 * has the same timeout, duplicate concurrent work is collapsed, and usage is
 * recorded without ever leaking the key or the lecture text into logs.
 */
import { GoogleGenAI } from '@google/genai';
import { env } from '@/lib/env';
import type { Actor } from '@/lib/types';
import { isAppError, serviceUnavailable } from '@/server/errors';
import { logServerError } from '@/server/logging';
import { withActor } from '@/server/db/client';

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

function client(): GoogleGenAI {
  const apiKey = env.geminiApiKey;
  if (!apiKey) {
    throw serviceUnavailable(
      'The AI Study Assistant is not configured yet. Ask an administrator to set GEMINI_API_KEY on the server.',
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
          env.geminiModel,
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

async function run(options: GeminiInteractionOptions): Promise<GeminiInteractionResult> {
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
    if (isAppError(error)) throw error;
    logServerError(error, { event: 'ai_gemini_failed', operation: options.operation });
    throw serviceUnavailable('The AI Study Assistant is temporarily unavailable. Please try again.');
  }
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
