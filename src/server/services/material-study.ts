/**
 * AI Study Assistant service (legacy per-material assistant). Requests run
 * through the shared AI facade (`runGeminiInteraction`): Gemini first, with
 * the OpenAI-compatible fallback provider when configured.
 *
 * All requests authorise the caller against the same material visibility rules
 * as file downloads (`authoriseMaterialRead`): students only ever study
 * approved materials, while uploaders and administrators may also study their
 * pending or rejected submissions.
 */
import { z } from 'zod';
import type { Actor, Material } from '@/lib/types';
import { aiConfigured, runGeminiInteraction } from '@/server/ai/gemini';
import { badRequest, isAppError, notFound, serviceUnavailable } from '@/server/errors';
import { logServerError } from '@/server/logging';
import { canonicalMime, findFormat, isVideoExtension } from '@/server/materials/file-policy';
import { authoriseMaterialRead } from '@/server/services/materials';
import { getStorage } from '@/server/storage';

export type StudyMode = 'summary' | 'quiz' | 'flashcards' | 'ask';

export interface StudyQuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface StudyFlashcard {
  term: string;
  definition: string;
  example?: string;
}

export type StudyRequest =
  | { mode: 'summary' }
  | { mode: 'quiz' }
  | { mode: 'flashcards' }
  | { mode: 'ask'; question: string; previousInteractionId?: string };

export type StudyResult =
  | { mode: 'summary'; text: string; interactionId: string }
  | { mode: 'quiz'; questions: StudyQuizQuestion[]; interactionId: string }
  | { mode: 'flashcards'; cards: StudyFlashcard[]; interactionId: string }
  | { mode: 'ask'; answer: string; interactionId: string };

const quizResponseSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(1),
        options: z.array(z.string().min(1)).min(2).max(6),
        correctIndex: z.number().int().min(0),
        explanation: z.string().min(1),
      }),
    )
    .min(1)
    .max(10),
});

const flashcardsResponseSchema = z.object({
  cards: z
    .array(
      z.object({
        term: z.string().min(1),
        definition: z.string().min(1),
        example: z.string().optional(),
      }),
    )
    .min(1)
    .max(15),
});

const QUIZ_JSON_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      description: 'Multiple-choice practice questions grounded in the lecture material.',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'The question prompt.' },
          options: {
            type: 'array',
            description: 'Exactly four distinct answer choices.',
            items: { type: 'string' },
          },
          correctIndex: {
            type: 'integer',
            description: 'Zero-based index (0 to 3) of the correct option.',
          },
          explanation: {
            type: 'string',
            description: 'Brief explanation referencing the material.',
          },
        },
        required: ['question', 'options', 'correctIndex', 'explanation'],
      },
    },
  },
  required: ['questions'],
};

const FLASHCARDS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    cards: {
      type: 'array',
      description: 'Key concepts and definitions from the lecture material.',
      items: {
        type: 'object',
        properties: {
          term: { type: 'string', description: 'Concept, term, or formula name.' },
          definition: { type: 'string', description: 'Clear, accurate explanation.' },
          example: {
            type: 'string',
            description: 'Optional short example or context from the material.',
          },
        },
        required: ['term', 'definition'],
      },
    },
  },
  required: ['cards'],
};

function buildSystemInstruction(material: Material): string {
  const details = [
    `Course: ${material.courseName}${material.courseCode ? ` (${material.courseCode})` : ''}`,
    `Title: ${material.title}`,
    material.topic ? `Topic: ${material.topic}` : null,
    material.lecturerName ? `Lecturer: ${material.lecturerName}` : null,
    `Academic Year: ${material.academicYear}, Semester ${material.semester}`,
    material.description ? `Description: ${material.description}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  return [
    'You are the ClassVault AI Study Assistant helping a university student understand their course material.',
    'Ground every answer strictly in the provided lecture material. If the student asks about something not covered in the material, state that clearly before giving brief general context if helpful.',
    'Keep explanations clear, accurate, well-structured, and concise.',
    '',
    'Material context:',
    details,
  ].join('\n');
}

type MultimodalBlock =
  | { type: 'image'; data: string; mime_type: string }
  | { type: 'video'; data: string; mime_type: string }
  | { type: 'document'; data: string; mime_type: string };

function buildMediaBlock(filename: string, bytes: Buffer): MultimodalBlock {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  if (!findFormat(extension)) {
    throw badRequest('This file format cannot be analysed by the AI Study Assistant.');
  }

  const mimeType = canonicalMime(extension);
  const data = bytes.toString('base64');

  if (extension === 'jpg' || extension === 'jpeg' || extension === 'png') {
    return { type: 'image', data, mime_type: mimeType };
  }
  if (isVideoExtension(extension)) {
    return { type: 'video', data, mime_type: mimeType };
  }
  return { type: 'document', data, mime_type: mimeType };
}

async function readMaterialBytes(material: Material): Promise<Buffer> {
  let bytes: Buffer;
  try {
    bytes = await getStorage().get(material.storagePath);
  } catch (error) {
    logServerError(error, { event: 'ai_study_storage_read_failed' });
    throw notFound('The stored file for this material could not be read.');
  }

  if (bytes.length === 0) {
    throw badRequest('This material file is empty and cannot be analysed.');
  }
  return bytes;
}

function parseJsonOutput<T>(rawText: string | undefined, schema: z.ZodType<T>): T {
  if (!rawText) {
    throw serviceUnavailable('The AI Study Assistant did not return any output. Please try again.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw serviceUnavailable('The AI Study Assistant returned an unreadable response. Please try again.');
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw serviceUnavailable('The AI Study Assistant returned an incomplete response. Please try again.');
  }
  return result.data;
}

/** Generate summaries, practice quizzes, flashcards, or Q&A for an authorised material. */
export async function studyMaterial(
  actor: Actor,
  materialId: string,
  request: StudyRequest,
): Promise<StudyResult> {
  const material = await authoriseMaterialRead(actor, materialId);

  if (!aiConfigured()) {
    throw serviceUnavailable(
      'The AI Study Assistant is not configured yet. Ask an administrator to set GEMINI_API_KEY or AI_FALLBACK_API_KEY on the server.',
    );
  }

  const systemInstruction = buildSystemInstruction(material);

  try {
    if (request.mode === 'ask' && request.previousInteractionId) {
      const interaction = await runGeminiInteraction({
        actor,
        materialId: material.id,
        operation: 'study_ask_followup',
        systemInstruction,
        input: request.question,
        store: true,
        previousInteractionId: request.previousInteractionId,
      });

      const answer = interaction.text.trim();
      if (!answer) {
        throw serviceUnavailable('The AI Study Assistant did not return an answer. Please try again.');
      }

      return {
        mode: 'ask',
        answer,
        interactionId: interaction.interactionId,
      };
    }

    const bytes = await readMaterialBytes(material);
    const mediaBlock = buildMediaBlock(material.originalFilename, bytes);

    if (request.mode === 'summary') {
      const interaction = await runGeminiInteraction({
        actor,
        materialId: material.id,
        operation: 'study_summary',
        systemInstruction,
        store: true,
        input: [
          mediaBlock,
          {
            type: 'text',
            text: [
              'Create a concise, well-organized study summary of this lecture material.',
              'Include:',
              '1. Overview (2-3 sentences)',
              '2. Key Concepts (bulleted with clear explanations)',
              '3. Important Details, Formulas, or Examples (if present in the material)',
              '4. Quick Review Checklist (3-5 points to remember for exams)',
            ].join('\n'),
          },
        ],
      });

      const text = interaction.text.trim();
      if (!text) {
        throw serviceUnavailable('The AI Study Assistant could not summarise this material.');
      }

      return {
        mode: 'summary',
        text,
        interactionId: interaction.interactionId,
      };
    }

    if (request.mode === 'quiz') {
      const interaction = await runGeminiInteraction({
        actor,
        materialId: material.id,
        operation: 'study_quiz',
        systemInstruction,
        store: false,
        responseSchema: QUIZ_JSON_SCHEMA,
        input: [
          mediaBlock,
          {
            type: 'text',
            text: 'Generate 5 multiple-choice practice questions to test understanding of this material. Each question must have exactly 4 distinct options and a concise explanation.',
          },
        ],
      });

      const parsed = parseJsonOutput(interaction.text, quizResponseSchema);
      const normalizedQuestions = parsed.questions.map((item) => ({
        ...item,
        correctIndex: Math.min(Math.max(0, item.correctIndex), item.options.length - 1),
      }));

      return {
        mode: 'quiz',
        questions: normalizedQuestions,
        interactionId: interaction.interactionId,
      };
    }

    if (request.mode === 'flashcards') {
      const interaction = await runGeminiInteraction({
        actor,
        materialId: material.id,
        operation: 'study_flashcards',
        systemInstruction,
        store: false,
        responseSchema: FLASHCARDS_JSON_SCHEMA,
        input: [
          mediaBlock,
          {
            type: 'text',
            text: 'Extract 6 to 8 high-value study flashcards (key terms, concepts, or formulas) from this material, each with a clear definition and an optional short example.',
          },
        ],
      });

      const parsed = parseJsonOutput(interaction.text, flashcardsResponseSchema);
      return {
        mode: 'flashcards',
        cards: parsed.cards,
        interactionId: interaction.interactionId,
      };
    }

    // Initial 'ask' turn with full material context
    const interaction = await runGeminiInteraction({
      actor,
      materialId: material.id,
      operation: 'study_ask',
      systemInstruction,
      store: true,
      input: [
        mediaBlock,
        {
          type: 'text',
          text: request.question,
        },
      ],
    });

    const answer = interaction.text.trim();
    if (!answer) {
      throw serviceUnavailable('The AI Study Assistant did not return an answer. Please try again.');
    }

    return {
      mode: 'ask',
      answer,
      interactionId: interaction.interactionId,
    };
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }
    logServerError(error, { event: 'ai_study_gemini_failed' });
    throw serviceUnavailable('The AI Study Assistant is temporarily unavailable. Please try again.');
  }
}
