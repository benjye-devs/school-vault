/**
 * AI Study Assistant service (legacy per-material assistant). Requests run
 * through the shared AI provider (`runAiInteraction`): lecture text is
 * extracted first (PDF/PPTX/DOCX/XLSX), images are sent directly, and
 * follow-up questions carry the conversation history statelessly.
 *
 * All requests authorise the caller against the same material visibility rules
 * as file downloads (`authoriseMaterialRead`): students only ever study
 * approved materials, while uploaders and administrators may also study their
 * pending or rejected submissions.
 */
import { z } from 'zod';
import type { Actor, Material } from '@/lib/types';
import {
  AI_NOT_CONFIGURED_MESSAGE,
  aiConfigured,
  runAiInteraction,
  type AiInput,
} from '@/server/ai/provider';
import { badRequest, isAppError, notFound, serviceUnavailable } from '@/server/errors';
import { logServerError } from '@/server/logging';
import {
  extractStudySource,
  formatSourceContext,
  type StudySource,
} from '@/server/materials/text-extraction';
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
  | {
      mode: 'ask';
      question: string;
      /** Earlier Q&A turns, oldest first. Stateless: resent every request. */
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    };

export type StudyResult =
  | { mode: 'summary'; text: string }
  | { mode: 'quiz'; questions: StudyQuizQuestion[] }
  | { mode: 'flashcards'; cards: StudyFlashcard[] }
  | { mode: 'ask'; answer: string };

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

/**
 * Build the provider input for one instruction against an extracted source.
 * Text sources are inlined; images are sent as media blocks. Scanned-PDF
 * document blocks and videos cannot be read by the AI provider, so they
 * fail with an actionable message instead of a provider error.
 */
function studyInput(source: StudySource, instruction: string): AiInput {
  if (source.kind === 'media') {
    if (source.media.type === 'document') {
      throw badRequest(
        'This PDF has no readable text layer (it looks like scanned pages), and the AI provider cannot read scanned PDFs directly. Ask the uploader for a text-based PDF or page images.',
      );
    }
    if (source.media.type === 'video') {
      throw badRequest(
        'The AI provider cannot read videos directly. Please use a text-based document or transcript for this material.',
      );
    }
    return [source.media, { type: 'text', text: instruction }];
  }
  return [
    {
      type: 'text',
      text: `Lecture material:\n\n${formatSourceContext(source)}\n\n---\n\n${instruction}`,
    },
  ];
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
    throw serviceUnavailable(AI_NOT_CONFIGURED_MESSAGE);
  }

  const systemInstruction = buildSystemInstruction(material);

  try {
    const bytes = await readMaterialBytes(material);
    const source = await extractStudySource(material, bytes);

    if (request.mode === 'summary') {
      const interaction = await runAiInteraction({
        actor,
        materialId: material.id,
        operation: 'study_summary',
        systemInstruction,
        input: studyInput(
          source,
          [
            'Create a concise, well-organized study summary of this lecture material.',
            'Include:',
            '1. Overview (2-3 sentences)',
            '2. Key Concepts (bulleted with clear explanations)',
            '3. Important Details, Formulas, or Examples (if present in the material)',
            '4. Quick Review Checklist (3-5 points to remember for exams)',
          ].join('\n'),
        ),
      });

      const text = interaction.text.trim();
      if (!text) {
        throw serviceUnavailable('The AI Study Assistant could not summarise this material.');
      }

      return { mode: 'summary', text };
    }

    if (request.mode === 'quiz') {
      const interaction = await runAiInteraction({
        actor,
        materialId: material.id,
        operation: 'study_quiz',
        systemInstruction,
        responseSchema: QUIZ_JSON_SCHEMA,
        input: studyInput(
          source,
          'Generate 5 multiple-choice practice questions to test understanding of this material. Each question must have exactly 4 distinct options and a concise explanation.',
        ),
      });

      const parsed = parseJsonOutput(interaction.text, quizResponseSchema);
      const normalizedQuestions = parsed.questions.map((item) => ({
        ...item,
        correctIndex: Math.min(Math.max(0, item.correctIndex), item.options.length - 1),
      }));

      return { mode: 'quiz', questions: normalizedQuestions };
    }

    if (request.mode === 'flashcards') {
      const interaction = await runAiInteraction({
        actor,
        materialId: material.id,
        operation: 'study_flashcards',
        systemInstruction,
        responseSchema: FLASHCARDS_JSON_SCHEMA,
        input: studyInput(
          source,
          'Extract 6 to 8 high-value study flashcards (key terms, concepts, or formulas) from this material, each with a clear definition and an optional short example.',
        ),
      });

      const parsed = parseJsonOutput(interaction.text, flashcardsResponseSchema);
      return { mode: 'flashcards', cards: parsed.cards };
    }

    // 'ask': resend the material context plus the recent conversation turns.
    const history = (request.history ?? []).slice(-10).map((turn) => ({
      role: turn.role,
      content: turn.content,
    }));
    const interaction = await runAiInteraction({
      actor,
      materialId: material.id,
      operation: 'study_ask',
      systemInstruction,
      history,
      input: studyInput(source, request.question),
    });

    const answer = interaction.text.trim();
    if (!answer) {
      throw serviceUnavailable('The AI Study Assistant did not return an answer. Please try again.');
    }

    return { mode: 'ask', answer };
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }
    logServerError(error, { event: 'ai_study_failed' });
    throw serviceUnavailable('The AI Study Assistant is temporarily unavailable. Please try again.');
  }
}
