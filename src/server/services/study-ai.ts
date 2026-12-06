/**
 * Lecture-grounded generation for the AI Learning System.
 *
 * Every prompt receives the extracted lecture (or an inline document block),
 * the list of references the model is allowed to cite, and a strict JSON
 * schema. Output is validated and normalised before it reaches the database or
 * the browser, so a malformed or over-eager model response cannot corrupt a
 * study workspace.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { env } from '@/lib/env';
import type {
  Material,
  QuizCorrectAnswer,
  QuizQuestionKind,
  StudyDifficulty,
  StudyExplanationKind,
} from '@/lib/types';
import { isAppError, notFound, serviceUnavailable, badRequest } from '@/server/errors';
import { logServerError } from '@/server/logging';
import { withActor } from '@/server/db/client';
import { getStorage } from '@/server/storage';
import {
  allowedSourceRefs,
  extractStudySource,
  formatSourceContext,
  sanitiseSourceRef,
  sanitiseSourceRefs,
  type StudySource,
} from '@/server/materials/text-extraction';
import {
  geminiConfigured,
  parseStructuredOutput,
  runGeminiInteraction,
  type GeminiInteractionResult,
} from '@/server/ai/gemini';
import type { Actor } from '@/lib/types';

/* -------------------------------------------------------------------------- */
/* Source loading                                                              */
/* -------------------------------------------------------------------------- */

export interface LoadedSource {
  source: StudySource;
  fingerprint: string;
}

/**
 * Small per-instance cache of extracted text. A lecture is immutable while its
 * `updated_at` and size stay the same, so the PDF/PPTX is not unpacked again on
 * every follow-up action. Media sources are not cached because base64 payloads
 * are large.
 */
const sourceCache = new Map<string, LoadedSource>();
const MAX_SOURCE_CACHE = 8;

function fingerprintFor(material: Material): string {
  return createHash('sha256')
    .update(`${material.id}|${material.updatedAt}|${material.fileSize}|${material.originalFilename}`)
    .digest('hex')
    .slice(0, 32);
}

export function materialFingerprint(material: Material): string {
  return fingerprintFor(material);
}

export async function loadStudySource(material: Material): Promise<LoadedSource> {
  const fingerprint = fingerprintFor(material);
  const cached = sourceCache.get(fingerprint);
  if (cached) return cached;

  let bytes: Buffer;
  try {
    bytes = await getStorage().get(material.storagePath);
  } catch (error) {
    logServerError(error, { event: 'study_source_read_failed', materialId: material.id });
    throw notFound('The stored file for this material could not be read.');
  }

  const source = await extractStudySource(material, bytes);
  const loaded = { source, fingerprint };

  if (source.kind === 'text') {
    if (sourceCache.size >= MAX_SOURCE_CACHE) {
      const oldest = sourceCache.keys().next().value;
      if (oldest) sourceCache.delete(oldest);
    }
    sourceCache.set(fingerprint, loaded);
  }

  return loaded;
}

/** Drop a cached extraction (used when tests reset the database). */
export function clearStudySourceCache(): void {
  sourceCache.clear();
}

export interface MaterialStudySection {
  number: number;
  ref: string;
  preview: string;
}

export interface MaterialSectionsResult {
  supported: boolean;
  supportsSectionSelection: boolean;
  sectionType: 'page' | 'slide' | 'full';
  sections: MaterialStudySection[];
  totalSections: number;
  reason: string | null;
}

/**
 * Isolate a single page or slide from an extracted text source.
 * Rejects invalid numbers and formats without page/slide boundaries so we never
 * silently pretend a page was isolated when only full-document text or media exists.
 */
export function isolateStudySourceSection(
  source: StudySource,
  sectionNumber?: number | null,
): StudySource {
  if (sectionNumber === undefined || sectionNumber === null) return source;
  if (!Number.isInteger(sectionNumber) || sectionNumber < 1) {
    throw badRequest('Page or slide number must be a positive integer.');
  }
  if (source.kind !== 'text') {
    throw badRequest('Individual page or slide selection is not supported for this file.');
  }

  const prefix = source.slideCount !== null ? `Slide ${sectionNumber}` : `Page ${sectionNumber}`;
  const matching = source.chunks.filter(
    (chunk) => chunk.ref === prefix || chunk.ref.startsWith(`${prefix} (`),
  );
  if (matching.length === 0) {
    throw badRequest(`${prefix} was not found in this document.`);
  }

  return {
    ...source,
    chunks: matching,
    totalChars: matching.reduce((sum, chunk) => sum + chunk.text.length, 0),
    truncated: false,
  };
}

/**
 * Inspect a material's extractable pages or slides for the AI Study Hub selector.
 */
export async function listMaterialSections(material: Material): Promise<MaterialSectionsResult> {
  try {
    const { source } = await loadStudySource(material);
    if (source.kind === 'media') {
      return {
        supported: true,
        supportsSectionSelection: false,
        sectionType: 'full',
        sections: [],
        totalSections: 0,
        reason: source.reason,
      };
    }

    const sectionMap = new Map<number, MaterialStudySection>();
    const isSlides = source.slideCount !== null;
    const pattern = isSlides ? /^Slide (\d+)(?:\s+\(part \d+\))?$/ : /^Page (\d+)(?:\s+\(part \d+\))?$/;

    for (const chunk of source.chunks) {
      const match = chunk.ref.match(pattern);
      if (!match) continue;
      const num = Number.parseInt(match[1], 10);
      if (!sectionMap.has(num)) {
        const preview = chunk.text.replace(/\s+/g, ' ').trim().slice(0, 220);
        sectionMap.set(num, {
          number: num,
          ref: isSlides ? `Slide ${num}` : `Page ${num}`,
          preview: preview.length === 220 ? `${preview}…` : preview,
        });
      }
    }

    const sections = [...sectionMap.values()].sort((a, b) => a.number - b.number);
    if (sections.length === 0) {
      return {
        supported: true,
        supportsSectionSelection: false,
        sectionType: 'full',
        sections: [],
        totalSections: 0,
        reason: 'This file is studied as a complete document because it has no page or slide boundaries.',
      };
    }

    return {
      supported: true,
      supportsSectionSelection: true,
      sectionType: isSlides ? 'slide' : 'page',
      sections,
      totalSections: sections.length,
      reason: null,
    };
  } catch (error) {
    if (isAppError(error) && error.status === 400) {
      return {
        supported: false,
        supportsSectionSelection: false,
        sectionType: 'full',
        sections: [],
        totalSections: 0,
        reason: error.message,
      };
    }
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* Response cache                                                              */
/* -------------------------------------------------------------------------- */

function cacheKeyFor(material: Material, fingerprint: string, operation: string, params: unknown): string {
  return createHash('sha256')
    .update(`${material.id}|${fingerprint}|${operation}|${JSON.stringify(params ?? null)}`)
    .digest('hex');
}

async function readCache<T>(
  actor: Actor,
  materialId: string,
  cacheKey: string,
  parse: (value: unknown) => T,
): Promise<T | null> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ payload: unknown }>(
      `SELECT payload
         FROM public.ai_study_cache
        WHERE cache_key = $1 AND expires_at > now()`,
      [cacheKey],
    );
    return result.rows;
  });

  if (rows.length === 0) return null;
  try {
    return parse(rows[0].payload);
  } catch {
    return null;
  }
}

async function writeCache(
  actor: Actor,
  materialId: string,
  cacheKey: string,
  payload: unknown,
): Promise<void> {
  try {
    await withActor(actor.id, async (tx) => {
      await tx.query(
        `INSERT INTO public.ai_study_cache (material_id, cache_key, payload, expires_at)
         VALUES ($1, $2, $3::jsonb, now() + make_interval(hours => $4::int))
         ON CONFLICT (cache_key) DO UPDATE
           SET payload = EXCLUDED.payload,
               expires_at = EXCLUDED.expires_at,
               created_at = now()`,
        [materialId, cacheKey, JSON.stringify(payload), env.geminiCacheTtlHours],
      );
    });
  } catch (error) {
    // A cache write failure only costs a repeated generation; it must not fail
    // the request that already has a valid answer.
    logServerError(error, { event: 'ai_cache_write_failed', materialId });
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function materialDetails(material: Material): string {
  return [
    `Course: ${material.courseName}${material.courseCode ? ` (${material.courseCode})` : ''}`,
    `Title: ${material.title}`,
    material.topic ? `Topic folder: ${material.topic}` : null,
    material.lecturerName ? `Lecturer: ${material.lecturerName}` : null,
    `Academic year: ${material.academicYear}, Semester ${material.semester}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function systemInstruction(material: Material, source: StudySource, allowed: string[]): string {
  return [
    "You are ClassVault's AI Learning System helping a university student study their lecture material.",
    'Ground every lecture claim strictly in the supplied material. Never invent a fact, formula, page, slide, or citation.',
    'If the material does not cover something, say so explicitly rather than pretending it does.',
    `The only references you may cite are: ${allowed.length > 0 ? allowed.join(', ') : 'none'}.`,
    'Return only valid JSON that matches the requested schema. Do not wrap it in markdown fences.',
    '',
    'Material context:',
    materialDetails(material),
  ].join('\n');
}

function promptInput(
  material: Material,
  source: StudySource,
  instructions: string,
): Array<{ type: 'image' | 'video' | 'document'; data: string; mime_type: string } | { type: 'text'; text: string }> {
  if (source.kind === 'media') {
    return [source.media, { type: 'text', text: instructions }];
  }
  return [
    {
      type: 'text',
      text: `Lecture material:\n\n${formatSourceContext(source)}\n\n---\n\n${instructions}`,
    },
  ];
}

const difficulty = z.enum(['easy', 'medium', 'hard']);

function normaliseDifficulty(value: unknown, fallback: StudyDifficulty = 'medium'): StudyDifficulty {
  return value === 'easy' || value === 'medium' || value === 'hard' ? value : fallback;
}

function text(value: unknown, max = 4_000): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function stringList(value: unknown, maxItems = 12, maxLength = 500): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim().slice(0, maxLength) : ''))
    .filter(Boolean)
    .slice(0, maxItems);
}

/* -------------------------------------------------------------------------- */
/* Topics                                                                      */
/* -------------------------------------------------------------------------- */

const topicsSchema = z.object({
  topics: z
    .array(
      z.object({
        title: z.string().min(1),
        description: z.string().default(''),
        difficulty: z.string().default('medium'),
        learningObjectives: z.array(z.string()).default([]),
        subtopics: z
          .array(
            z.object({
              title: z.string().min(1),
              description: z.string().default(''),
              sourceRefs: z.array(z.string()).default([]),
            }),
          )
          .default([]),
        sourceRefs: z.array(z.string()).default([]),
      }),
    )
    .min(1)
    .max(12),
});

const TOPICS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    topics: {
      type: 'array',
      description: 'The main topics of the lecture, in teaching order.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string', description: 'Two to four beginner-friendly sentences.' },
          difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
          learningObjectives: { type: 'array', items: { type: 'string' } },
          subtopics: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                description: { type: 'string' },
                sourceRefs: { type: 'array', items: { type: 'string' } },
              },
              required: ['title', 'description'],
            },
          },
          sourceRefs: { type: 'array', items: { type: 'string' } },
        },
        required: ['title', 'description', 'difficulty', 'learningObjectives', 'subtopics', 'sourceRefs'],
      },
    },
  },
  required: ['topics'],
};

export interface GeneratedTopic {
  title: string;
  description: string;
  difficulty: StudyDifficulty;
  learningObjectives: string[];
  subtopics: Array<{ title: string; description: string; sourceRefs: string[] }>;
  sourceRefs: string[];
}

export interface GeneratedTopicMap {
  topics: GeneratedTopic[];
  cached: boolean;
}

export async function generateTopicMap(
  actor: Actor,
  material: Material,
  options: { refresh?: boolean; section?: number | null; difficulty?: StudyDifficulty } = {},
): Promise<GeneratedTopicMap> {
  if (!geminiConfigured()) throw serviceUnavailable(aiNotConfiguredMessage());

  const { source: fullSource, fingerprint } = await loadStudySource(material);
  const source = isolateStudySourceSection(fullSource, options.section);
  const allowed = allowedSourceRefs(source);
  const key = cacheKeyFor(material, fingerprint, 'topics', {
    section: options.section ?? null,
    difficulty: options.difficulty ?? null,
  });

  if (!options.refresh) {
    const cached = await readCache(actor, material.id, key, parseTopicsPayload);
    if (cached) return { topics: cached, cached: true };
  }

  const instructions = [
    options.section
      ? `Analyse the selected section (${allowed.join(', ')}) of this lecture and identify its main topics.`
      : 'Analyse this lecture and identify its main topics.',
    options.section
      ? 'Return between 1 and 5 main topics in teaching order.'
      : 'Return between 3 and 8 main topics in teaching order.',
    options.difficulty
      ? `Target difficulty level for explanations: ${options.difficulty}.`
      : null,
    'For each topic include: a clear title, a 2-4 sentence beginner-friendly description, a difficulty, 2-4 learning objectives, 2-5 subtopics with short descriptions and source references, and the source references for the topic itself.',
    'Use only the allowed references provided above. Do not invent page or slide numbers.',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const result = await runGeminiInteraction(
    {
      actor,
      materialId: material.id,
      operation: 'topics',
      systemInstruction: systemInstruction(material, source, allowed),
      input: promptInput(material, source, instructions),
      responseSchema: TOPICS_JSON_SCHEMA,
    },
    key,
  );

  const parsed = parseStructuredOutput(result, (value) => topicsSchema.parse(value));
  const topics = parsed.topics.slice(0, 8).map((topic) => ({
    title: text(topic.title, 200),
    description: text(topic.description, 2_000),
    difficulty: normaliseDifficulty(topic.difficulty),
    learningObjectives: stringList(topic.learningObjectives, 8, 300),
    subtopics: topic.subtopics.slice(0, 8).map((subtopic) => ({
      title: text(subtopic.title, 200),
      description: text(subtopic.description, 1_500),
      sourceRefs: sanitiseSourceRefs(subtopic.sourceRefs, allowed),
    })),
    sourceRefs: sanitiseSourceRefs(topic.sourceRefs, allowed),
  }));

  if (topics.length === 0) {
    throw serviceUnavailable('The AI Study Assistant could not identify any topics in this material.');
  }

  await writeCache(actor, material.id, key, topics);
  return { topics, cached: false };
}

/* -------------------------------------------------------------------------- */
/* Independent Study — Topic Generation                                        */
/* -------------------------------------------------------------------------- */

const INDEPENDENT_TOPICS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    topics: {
      type: 'array',
      description: 'The main topics for an independent study session.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string', description: 'Two to four beginner-friendly sentences.' },
          difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
          learningObjectives: { type: 'array', items: { type: 'string' } },
          subtopics: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                description: { type: 'string' },
                sourceRefs: { type: 'array', items: { type: 'string' } },
              },
              required: ['title', 'description'],
            },
          },
          sourceRefs: { type: 'array', items: { type: 'string' } },
        },
        required: ['title', 'description', 'difficulty', 'learningObjectives', 'subtopics', 'sourceRefs'],
      },
      minItems: 3,
      maxItems: 8,
    },
  },
  required: ['topics'],
};

export interface IndependentGeneratedTopic {
  title: string;
  description: string;
  difficulty: StudyDifficulty;
  learningObjectives: string[];
  subtopics: Array<{ title: string; description: string; sourceRefs: string[] }>;
  sourceRefs: string[];
}

/**
 * Generate a topic map for an independent study session (no material).
 * Runs outside any database transaction; persistence is handled by `ai-study-hub.ts`.
 */
export async function generateTopicsForIndependent(
  actor: Actor,
  course: { id: string; courseName: string; courseCode: string | null; academicYear: string; semester: number },
  topicTitle: string,
  difficulty: StudyDifficulty,
): Promise<GeneratedTopic[]> {
  if (!geminiConfigured()) throw serviceUnavailable(aiNotConfiguredMessage());

  const systemInstruction = [
    "You are ClassVault's AI Learning System helping a university student study independently.",
    'The student has not uploaded lecture material; you are generating a study guide from your training knowledge.',
    'Ground the content in standard university-level curriculum for the given course and topic.',
    'Return only valid JSON that matches the requested schema. Do not wrap it in markdown fences.',
    '',
    'Course context:',
    `Course: ${course.courseName}${course.courseCode ? ` (${course.courseCode})` : ''}`,
    `Academic year: ${course.academicYear}, Semester ${course.semester}`,
    `Study topic: ${topicTitle}`,
    `Target difficulty: ${difficulty}`,
  ].join('\n');

  const instructions = [
    `Create a structured topic map for "${topicTitle}" at ${difficulty} difficulty.`,
    'Return between 3 and 6 main subtopics in logical teaching order.',
    'For each subtopic include: a clear title, a 2-4 sentence beginner-friendly description, a difficulty, 2-4 learning objectives, 2-4 sub-subtopics with short descriptions, and generic source references (e.g. "Textbook", "Standard curriculum").',
    'Use only generic academic references. Do not invent specific page or slide numbers from a non-existent lecture.',
  ].join('\n');

  const result = await runGeminiInteraction(
    {
      actor,
      materialId: undefined,
      operation: 'independent_topics',
      systemInstruction,
      input: [{ type: 'text', text: instructions }],
      responseSchema: INDEPENDENT_TOPICS_JSON_SCHEMA,
    },
    `independent:${actor.id}:${course.id}:${topicTitle}:${difficulty}`,
  );

  const parsed = parseStructuredOutput(result, (value) => topicsSchema.parse(value));
  const topics = parsed.topics.slice(0, 6).map((topic) => ({
    title: text(topic.title, 200),
    description: text(topic.description, 2_000),
    difficulty: normaliseDifficulty(topic.difficulty),
    learningObjectives: stringList(topic.learningObjectives, 8, 300),
    subtopics: topic.subtopics.slice(0, 8).map((subtopic) => ({
      title: text(subtopic.title, 200),
      description: text(subtopic.description, 1_500),
      sourceRefs: stringList(subtopic.sourceRefs, 6, 80),
    })),
    sourceRefs: stringList(topic.sourceRefs, 8, 80),
  }));

  if (topics.length === 0) {
    throw serviceUnavailable('The AI Study Assistant could not generate a topic map for this subject.');
  }

  return topics;
}

function parseTopicsPayload(value: unknown): GeneratedTopic[] {
  const parsed = topicsSchema.parse(value);
  return parsed.topics.slice(0, 8).map((topic) => ({
    title: text(topic.title, 200),
    description: text(topic.description, 2_000),
    difficulty: normaliseDifficulty(topic.difficulty),
    learningObjectives: stringList(topic.learningObjectives, 8, 300),
    subtopics: Array.isArray(topic.subtopics)
      ? topic.subtopics.slice(0, 8).map((subtopic) => ({
          title: text(subtopic.title, 200),
          description: text(subtopic.description, 1_500),
          sourceRefs: stringList(subtopic.sourceRefs, 6, 80),
        }))
      : [],
    sourceRefs: stringList(topic.sourceRefs, 8, 80),
  }));
}

/* -------------------------------------------------------------------------- */
/* Explanations                                                                */
/* -------------------------------------------------------------------------- */

const explanationSchema = z.object({
  content: z.string().min(1),
  terminology: z
    .array(z.object({ term: z.string().min(1), definition: z.string().min(1) }))
    .default([]),
  realWorldExamples: z
    .array(
      z.object({
        title: z.string().min(1),
        explanation: z.string().min(1),
        sourceRef: z.string().optional(),
      }),
    )
    .default([]),
  examPoints: z.array(z.string()).default([]),
  summary: z.string().default(''),
  sourceRefs: z.array(z.string()).default([]),
});

const EXPLANATION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    content: { type: 'string', description: 'The explanation, in clear beginner-friendly English.' },
    terminology: {
      type: 'array',
      items: {
        type: 'object',
        properties: { term: { type: 'string' }, definition: { type: 'string' } },
        required: ['term', 'definition'],
      },
    },
    realWorldExamples: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          explanation: { type: 'string' },
          sourceRef: { type: 'string' },
        },
        required: ['title', 'explanation'],
      },
    },
    examPoints: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
    sourceRefs: { type: 'array', items: { type: 'string' } },
  },
  required: ['content', 'terminology', 'realWorldExamples', 'examPoints', 'summary', 'sourceRefs'],
};

export interface GeneratedExplanation {
  content: string;
  terminology: Array<{ term: string; definition: string }>;
  realWorldExamples: Array<{ title: string; explanation: string; sourceRef: string | null }>;
  examPoints: string[];
  summary: string | null;
  sourceRefs: string[];
  cached: boolean;
}

const EXPLANATION_FOCUS: Record<StudyExplanationKind, string> = {
  overview:
    'Explain the whole topic from the beginning. Start with the big idea, then the important details, then a worked example if the lecture has one. Assume the student has never seen this topic.',
  simpler:
    'Rewrite the explanation in even simpler English. Use short sentences and everyday words. Do not add facts that are not in the lecture.',
  example:
    'Give one new, concrete real-world example that illustrates this topic. Explain each step of the example and connect it back to the lecture.',
  steps:
    'Break the topic into a numbered step-by-step process a student could follow. Keep every step grounded in the lecture.',
  define:
    'Focus on the terminology: define every key term precisely and explain how the terms relate to each other.',
  why:
    'Explain why this topic matters, where it is used, and what goes wrong if it is misunderstood. Stay grounded in the lecture.',
  summary:
    'Give a very short revision summary: five bullet points at most, plus the one idea the student must remember.',
};

export async function generateExplanation(
  actor: Actor,
  material: Material,
  topic: { title: string; description: string; learningObjectives: string[]; subtopics: unknown },
  kind: StudyExplanationKind,
  options: { refresh?: boolean; section?: number | null; difficulty?: StudyDifficulty } = {},
): Promise<GeneratedExplanation> {
  if (!geminiConfigured()) throw serviceUnavailable(aiNotConfiguredMessage());

  const { source: fullSource, fingerprint } = await loadStudySource(material);
  const source = isolateStudySourceSection(fullSource, options.section);
  const allowed = allowedSourceRefs(source);
  const key = cacheKeyFor(material, fingerprint, `explanation:${kind}`, {
    topic,
    section: options.section ?? null,
    difficulty: options.difficulty ?? null,
  });

  if (!options.refresh) {
    const cached = await readCache(actor, material.id, key, parseExplanationPayload);
    if (cached) return { ...cached, cached: true };
  }

  const instructions = [
    `Topic: ${topic.title}`,
    topic.description ? `Topic description: ${topic.description}` : null,
    topic.learningObjectives.length > 0
      ? `Learning objectives:\n- ${topic.learningObjectives.join('\n- ')}`
      : null,
    options.section ? `Focus specifically on ${allowed.join(', ')}.` : null,
    options.difficulty ? `Target difficulty level: ${options.difficulty}.` : null,
    '',
    EXPLANATION_FOCUS[kind],
    'Also return: key terminology with definitions, one or two real-world examples, 2-4 likely exam points, a one-sentence summary, and the source references you used.',
    'Use only the allowed references provided above.',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const result = await runGeminiInteraction(
    {
      actor,
      materialId: material.id,
      operation: `explanation:${kind}`,
      systemInstruction: systemInstruction(material, source, allowed),
      input: promptInput(material, source, instructions),
      responseSchema: EXPLANATION_JSON_SCHEMA,
    },
    key,
  );

  const parsed = parseStructuredOutput(result, (value) => explanationSchema.parse(value));
  const explanation = normaliseExplanation(parsed, allowed);
  await writeCache(actor, material.id, key, explanation);
  return { ...explanation, cached: false };
}

function normaliseExplanation(
  value: z.infer<typeof explanationSchema>,
  allowed: string[],
): Omit<GeneratedExplanation, 'cached'> {
  return {
    content: text(value.content, 12_000),
    terminology: value.terminology.slice(0, 15).map((item) => ({
      term: text(item.term, 200),
      definition: text(item.definition, 1_000),
    })),
    realWorldExamples: value.realWorldExamples.slice(0, 5).map((item) => ({
      title: text(item.title, 200),
      explanation: text(item.explanation, 2_000),
      sourceRef: sanitiseSourceRef(item.sourceRef, allowed),
    })),
    examPoints: stringList(value.examPoints, 8, 500),
    summary: text(value.summary, 1_000) || null,
    sourceRefs: sanitiseSourceRefs(value.sourceRefs, allowed),
  };
}

function parseExplanationPayload(value: unknown): Omit<GeneratedExplanation, 'cached'> {
  const parsed = explanationSchema.parse(value);
  // The payload was already sanitised against the real source references when
  // it was written, so keep those refs instead of stripping them again with an
  // empty allow-list.
  return {
    content: text(parsed.content, 12_000),
    terminology: parsed.terminology.slice(0, 15).map((item) => ({
      term: text(item.term, 200),
      definition: text(item.definition, 1_000),
    })),
    realWorldExamples: parsed.realWorldExamples.slice(0, 5).map((item) => ({
      title: text(item.title, 200),
      explanation: text(item.explanation, 2_000),
      sourceRef: text(item.sourceRef, 80) || null,
    })),
    examPoints: stringList(parsed.examPoints, 8, 500),
    summary: text(parsed.summary, 1_000) || null,
    sourceRefs: stringList(parsed.sourceRefs, 12, 80),
  };
}

/* -------------------------------------------------------------------------- */
/* Flashcards                                                                  */
/* -------------------------------------------------------------------------- */

const flashcardsSchema = z.object({
  cards: z
    .array(
      z.object({
        front: z.string().min(1),
        back: z.string().min(1),
        example: z.string().optional(),
        sourceRef: z.string().optional(),
      }),
    )
    .min(1)
    .max(50),
});

const FLASHCARDS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    cards: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          front: { type: 'string', description: 'A question or key term.' },
          back: { type: 'string', description: 'A concise, accurate answer.' },
          example: { type: 'string' },
          sourceRef: { type: 'string' },
        },
        required: ['front', 'back'],
      },
    },
  },
  required: ['cards'],
};

export interface GeneratedFlashcard {
  front: string;
  back: string;
  example: string | null;
  sourceRef: string | null;
}

export async function generateFlashcards(
  actor: Actor,
  material: Material,
  options: {
    topic?: { title: string; description: string } | null;
    count: number;
    difficulty: StudyDifficulty;
    refresh?: boolean;
    section?: number | null;
  },
): Promise<{ cards: GeneratedFlashcard[]; cached: boolean }> {
  if (!geminiConfigured()) throw serviceUnavailable(aiNotConfiguredMessage());

  const count = Math.min(Math.max(Math.round(options.count), 4), 30);
  const { source: fullSource, fingerprint } = await loadStudySource(material);
  const source = isolateStudySourceSection(fullSource, options.section);
  const allowed = allowedSourceRefs(source);
  const params = {
    topic: options.topic ?? null,
    count,
    difficulty: options.difficulty,
    section: options.section ?? null,
  };
  const key = cacheKeyFor(material, fingerprint, 'flashcards', params);

  if (!options.refresh) {
    const cached = await readCache(actor, material.id, key, parseFlashcardsPayload);
    if (cached) return { cards: cached, cached: true };
  }

  const instructions = [
    options.topic
      ? `Focus only on this topic: ${options.topic.title}. ${options.topic.description}`
      : 'Cover the whole lecture, choosing the highest-value ideas for revision.',
    `Create exactly ${count} flashcards at ${options.difficulty} difficulty.`,
    'Each card must have a short front (a question or term) and a concise back (the answer or definition). Add a short example when helpful and a source reference when the lecture supports it.',
    'Do not create two cards that test the same fact.',
  ].join('\n');

  const result = await runGeminiInteraction(
    {
      actor,
      materialId: material.id,
      operation: 'flashcards',
      systemInstruction: systemInstruction(material, source, allowed),
      input: promptInput(material, source, instructions),
      responseSchema: FLASHCARDS_JSON_SCHEMA,
    },
    key,
  );

  const parsed = parseStructuredOutput(result, (value) => flashcardsSchema.parse(value));
  const cards = parsed.cards.slice(0, count).map((card) => ({
    front: text(card.front, 500),
    back: text(card.back, 2_000),
    example: text(card.example, 1_000) || null,
    sourceRef: sanitiseSourceRef(card.sourceRef, allowed),
  }));

  if (cards.length === 0) {
    throw serviceUnavailable('The AI Study Assistant could not create flashcards for this material.');
  }

  await writeCache(actor, material.id, key, cards);
  return { cards, cached: false };
}

function parseFlashcardsPayload(value: unknown): GeneratedFlashcard[] {
  const parsed = flashcardsSchema.parse(value);
  return parsed.cards.slice(0, 30).map((card) => ({
    front: text(card.front, 500),
    back: text(card.back, 2_000),
    example: text(card.example, 1_000) || null,
    sourceRef: text(card.sourceRef, 80) || null,
  }));
}

/* -------------------------------------------------------------------------- */
/* Quizzes                                                                     */
/* -------------------------------------------------------------------------- */

const quizSchema = z.object({
  questions: z
    .array(
      z.object({
        kind: z.enum(['mcq', 'true_false', 'short_answer']),
        question: z.string().min(1),
        options: z.array(z.string()).default([]),
        correctOptionIndex: z.number().int().optional(),
        acceptedAnswers: z.array(z.string()).default([]),
        explanation: z.string().default(''),
        sourceRef: z.string().optional(),
      }),
    )
    .min(1)
    .max(30),
});

const QUIZ_JSON_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['mcq', 'true_false', 'short_answer'] },
          question: { type: 'string' },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: 'Four options for mcq, ["True","False"] for true_false, [] for short_answer.',
          },
          correctOptionIndex: {
            type: 'integer',
            description: 'Zero-based correct option for mcq/true_false. Omit for short_answer.',
          },
          acceptedAnswers: {
            type: 'array',
            items: { type: 'string' },
            description: 'Accepted answers for short_answer. Empty otherwise.',
          },
          explanation: { type: 'string' },
          sourceRef: { type: 'string' },
        },
        required: ['kind', 'question', 'options', 'explanation'],
      },
    },
  },
  required: ['questions'],
};

export interface GeneratedQuizQuestion {
  kind: QuizQuestionKind;
  question: string;
  options: string[];
  correctAnswer: QuizCorrectAnswer;
  explanation: string;
  sourceRef: string | null;
}

export async function generateQuiz(
  actor: Actor,
  material: Material,
  options: {
    topic?: { title: string; description: string } | null;
    count: number;
    difficulty: StudyDifficulty;
    types: QuizQuestionKind[];
    section?: number | null;
  },
): Promise<GeneratedQuizQuestion[]> {
  if (!geminiConfigured()) throw serviceUnavailable(aiNotConfiguredMessage());

  const count = Math.min(Math.max(Math.round(options.count), 3), 20);
  const types = [...new Set(options.types)].filter(
    (type): type is QuizQuestionKind =>
      type === 'mcq' || type === 'true_false' || type === 'short_answer',
  );
  const chosenTypes = types.length > 0 ? types : ['mcq'];

  const { source: fullSource } = await loadStudySource(material);
  const source = isolateStudySourceSection(fullSource, options.section);
  const allowed = allowedSourceRefs(source);

  const instructions = [
    options.topic
      ? `Focus only on this topic: ${options.topic.title}. ${options.topic.description}`
      : 'Cover the whole lecture.',
    `Create exactly ${count} questions at ${options.difficulty} difficulty.`,
    `Use only these question types: ${chosenTypes.join(', ')}.`,
    'For mcq: exactly four distinct options and a zero-based correctOptionIndex.',
    'For true_false: options must be ["True","False"] and correctOptionIndex must be 0 or 1.',
    'For short_answer: options must be [], and acceptedAnswers must contain 1-4 acceptable answers.',
    'Every question needs a concise explanation grounded in the lecture and a source reference when possible.',
  ].join('\n');

  const result = await runGeminiInteraction(
    {
      actor,
      materialId: material.id,
      operation: 'quiz',
      systemInstruction: systemInstruction(material, source, allowed),
      input: promptInput(material, source, instructions),
      responseSchema: QUIZ_JSON_SCHEMA,
    },
    // Duplicate-request protection: an identical generation request that lands
    // at the same time shares this one call, but later attempts generate anew.
    undefined,
  );

  const parsed = parseStructuredOutput(result, (value) => quizSchema.parse(value));
  const questions: GeneratedQuizQuestion[] = [];

  for (const item of parsed.questions) {
    if (questions.length >= count) break;
    const kind = item.kind;
    if (!chosenTypes.includes(kind)) continue;

    const question = text(item.question, 2_000);
    if (!question) continue;

    if (kind === 'mcq') {
      const options = item.options.map((option) => text(option, 500)).filter(Boolean).slice(0, 4);
      if (options.length < 2) continue;
      const index = Math.min(Math.max(0, item.correctOptionIndex ?? 0), options.length - 1);
      questions.push({
        kind,
        question,
        options,
        correctAnswer: { index },
        explanation: text(item.explanation, 2_000),
        sourceRef: sanitiseSourceRef(item.sourceRef, allowed),
      });
      continue;
    }

    if (kind === 'true_false') {
      const index = item.correctOptionIndex === 1 ? 1 : 0;
      questions.push({
        kind,
        question,
        options: ['True', 'False'],
        correctAnswer: { index },
        explanation: text(item.explanation, 2_000),
        sourceRef: sanitiseSourceRef(item.sourceRef, allowed),
      });
      continue;
    }

    const accepted = item.acceptedAnswers
      .map((answer) => text(answer, 500))
      .filter(Boolean)
      .slice(0, 4);
    if (accepted.length === 0) continue;
    questions.push({
      kind: 'short_answer',
      question,
      options: [],
      correctAnswer: { accepted },
      explanation: text(item.explanation, 2_000),
      sourceRef: sanitiseSourceRef(item.sourceRef, allowed),
    });
  }

  if (questions.length === 0) {
    throw serviceUnavailable('The AI Study Assistant could not create a quiz for this material.');
  }
  return questions;
}

/* -------------------------------------------------------------------------- */
/* Chat                                                                        */
/* -------------------------------------------------------------------------- */

const chatSchema = z.object({
  lectureAnswer: z.string().default(''),
  extraContext: z.string().default(''),
  sourceRefs: z.array(z.string()).default([]),
});

const CHAT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    lectureAnswer: {
      type: 'string',
      description:
        'What the lecture says, grounded strictly in the material. If the lecture does not cover the question, say so here.',
    },
    extraContext: {
      type: 'string',
      description:
        'Optional general knowledge that is NOT in the lecture. Must start with a clear note that it is outside the lecture. Empty when not needed.',
    },
    sourceRefs: { type: 'array', items: { type: 'string' } },
  },
  required: ['lectureAnswer', 'extraContext', 'sourceRefs'],
};

export interface GeneratedChatAnswer {
  lectureAnswer: string;
  extraContext: string | null;
  sourceRefs: string[];
}

export async function answerStudyQuestion(
  actor: Actor,
  material: Material,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  question: string,
  options: { section?: number | null } = {},
): Promise<GeneratedChatAnswer> {
  if (!geminiConfigured()) throw serviceUnavailable(aiNotConfiguredMessage());

  const { source: fullSource } = await loadStudySource(material);
  const source = isolateStudySourceSection(fullSource, options.section);
  const allowed = allowedSourceRefs(source);
  const recent = history.slice(-8);

  const instructions = [
    'Answer the student question using the lecture material.',
    'Put anything the lecture actually supports in lectureAnswer. If the lecture does not cover it, say "This is not covered in the lecture material" in lectureAnswer instead of guessing.',
    'Put optional broader knowledge in extraContext and begin it with "Outside the lecture material:". Leave it empty when it adds nothing.',
    'Never fabricate a slide, page, formula, or quotation. Cite only the allowed references.',
    '',
    recent.length > 0
      ? `Recent conversation:\n${recent
          .map((turn) => `${turn.role === 'user' ? 'Student' : 'Assistant'}: ${turn.content}`)
          .join('\n')}`
      : '',
    '',
    `Student question: ${question}`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const result = await runGeminiInteraction(
    {
      actor,
      materialId: material.id,
      operation: 'chat',
      systemInstruction: systemInstruction(material, source, allowed),
      input: promptInput(material, source, instructions),
      responseSchema: CHAT_JSON_SCHEMA,
    },
    undefined,
  );

  const parsed = parseStructuredOutput(result, (value) => chatSchema.parse(value));
  const lectureAnswer = text(parsed.lectureAnswer, 8_000);
  const extraContext = text(parsed.extraContext, 6_000);

  if (!lectureAnswer) {
    throw serviceUnavailable('The AI Study Assistant did not return an answer. Please try again.');
  }

  return {
    lectureAnswer,
    extraContext: extraContext || null,
    sourceRefs: sanitiseSourceRefs(parsed.sourceRefs, allowed),
  };
}

/* -------------------------------------------------------------------------- */
/* Independent Study — Chat                                                    */
/* -------------------------------------------------------------------------- */

export async function answerIndependentStudyQuestion(
  actor: Actor,
  course: { courseName: string; courseCode: string | null; academicYear: string; semester: number },
  topic: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  question: string,
): Promise<GeneratedChatAnswer> {
  if (!geminiConfigured()) throw serviceUnavailable(aiNotConfiguredMessage());

  const systemInstruction = [
    "You are ClassVault's AI Learning System helping a university student study independently.",
    'The student has not uploaded lecture material; you are answering from your training knowledge.',
    'Ground the content in standard university-level curriculum for the given course and topic.',
    'Put the direct answer in lectureAnswer. If you\'re uncertain, say so.',
    'Put optional broader knowledge in extraContext and begin it with "Outside the standard curriculum:". Leave it empty when it adds nothing.',
    'Use generic academic references like "Textbook", "Lecture notes", "Standard curriculum". Do not invent specific page or slide numbers.',
    'Return only valid JSON that matches the requested schema.',
    '',
    'Course context:',
    `Course: ${course.courseName}${course.courseCode ? ` (${course.courseCode})` : ''}`,
    `Academic year: ${course.academicYear}, Semester ${course.semester}`,
    `Study topic: ${topic}`,
  ].join('\n');

  const recent = history.slice(-8);

  const instructions = [
    `Answer the student's question about "${topic}".`,
    'Provide a clear, accurate explanation suitable for a university student.',
    'If the topic is not in standard curriculum, acknowledge this in lectureAnswer.',
    'Add relevant context in extraContext starting with "Outside the standard curriculum:".',
    '',
    recent.length > 0
      ? `Recent conversation:\n${recent
          .map((turn) => `${turn.role === 'user' ? 'Student' : 'Assistant'}: ${turn.content}`)
          .join('\n')}`
      : '',
    '',
    `Student question: ${question}`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const result = await runGeminiInteraction(
    {
      actor,
      materialId: undefined,
      operation: 'independent_chat',
      systemInstruction,
      input: [{ type: 'text', text: instructions }],
      responseSchema: CHAT_JSON_SCHEMA,
    },
    undefined,
  );

  const parsed = parseStructuredOutput(result, (value) => chatSchema.parse(value));
  const lectureAnswer = text(parsed.lectureAnswer, 8_000);
  const extraContext = text(parsed.extraContext, 6_000);

  if (!lectureAnswer) {
    throw serviceUnavailable('The AI Study Assistant did not return an answer. Please try again.');
  }

  return {
    lectureAnswer,
    extraContext: extraContext || null,
    sourceRefs: stringList(parsed.sourceRefs, 6, 80),
  };
}

/* -------------------------------------------------------------------------- */
/* Independent Study — Explanations, Flashcards & Quizzes                      */
/* -------------------------------------------------------------------------- */

function independentSystemInstruction(
  course: { courseName: string; courseCode: string | null; academicYear: string; semester: number },
  studyTopic: string,
): string {
  return [
    "You are ClassVault's AI Learning System helping a university student study independently.",
    'The student has not uploaded lecture material; ground your content in standard university-level curriculum for this course and topic.',
    'Use only generic academic references such as "Standard curriculum" or "Textbook". Never invent specific slide or page numbers.',
    'Return only valid JSON that matches the requested schema. Do not wrap it in markdown fences.',
    '',
    'Course context:',
    `Course: ${course.courseName}${course.courseCode ? ` (${course.courseCode})` : ''}`,
    `Academic year: ${course.academicYear}, Semester ${course.semester}`,
    `Study topic: ${studyTopic}`,
  ].join('\n');
}

export async function generateIndependentExplanation(
  actor: Actor,
  course: { courseName: string; courseCode: string | null; academicYear: string; semester: number },
  studyTopic: string,
  subtopic: { title: string; description: string; learningObjectives: string[] },
  kind: StudyExplanationKind,
): Promise<Omit<GeneratedExplanation, 'cached'>> {
  if (!geminiConfigured()) throw serviceUnavailable(aiNotConfiguredMessage());

  const instructions = [
    `Subtopic: ${subtopic.title}`,
    subtopic.description ? `Description: ${subtopic.description}` : null,
    subtopic.learningObjectives.length > 0
      ? `Learning objectives:\n- ${subtopic.learningObjectives.join('\n- ')}`
      : null,
    '',
    EXPLANATION_FOCUS[kind],
    'Also return: key terminology with definitions, one or two real-world examples, 2-4 likely exam points, a one-sentence summary, and generic academic source references.',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const result = await runGeminiInteraction(
    {
      actor,
      materialId: undefined,
      operation: `independent_explanation:${kind}`,
      systemInstruction: independentSystemInstruction(course, studyTopic),
      input: [{ type: 'text', text: instructions }],
      responseSchema: EXPLANATION_JSON_SCHEMA,
    },
    undefined,
  );

  const parsed = parseStructuredOutput(result, (value) => explanationSchema.parse(value));
  return {
    content: text(parsed.content, 12_000),
    terminology: parsed.terminology.slice(0, 15).map((item) => ({
      term: text(item.term, 200),
      definition: text(item.definition, 1_000),
    })),
    realWorldExamples: parsed.realWorldExamples.slice(0, 5).map((item) => ({
      title: text(item.title, 200),
      explanation: text(item.explanation, 2_000),
      sourceRef: text(item.sourceRef, 80) || null,
    })),
    examPoints: stringList(parsed.examPoints, 8, 500),
    summary: text(parsed.summary, 1_000) || null,
    sourceRefs: stringList(parsed.sourceRefs, 8, 80),
  };
}

export async function generateIndependentFlashcards(
  actor: Actor,
  course: { courseName: string; courseCode: string | null; academicYear: string; semester: number },
  studyTopic: string,
  options: {
    subtopic?: { title: string; description: string } | null;
    count: number;
    difficulty: StudyDifficulty;
  },
): Promise<GeneratedFlashcard[]> {
  if (!geminiConfigured()) throw serviceUnavailable(aiNotConfiguredMessage());

  const count = Math.min(Math.max(Math.round(options.count), 4), 30);
  const instructions = [
    options.subtopic
      ? `Focus on this subtopic of "${studyTopic}": ${options.subtopic.title}. ${options.subtopic.description}`
      : `Cover the core concepts of "${studyTopic}".`,
    `Create exactly ${count} flashcards at ${options.difficulty} difficulty.`,
    'Each card must have a short front (a question or term) and a concise back (the answer or definition). Add a short example when helpful.',
    'Do not create two cards that test the same fact.',
  ].join('\n');

  const result = await runGeminiInteraction(
    {
      actor,
      materialId: undefined,
      operation: 'independent_flashcards',
      systemInstruction: independentSystemInstruction(course, studyTopic),
      input: [{ type: 'text', text: instructions }],
      responseSchema: FLASHCARDS_JSON_SCHEMA,
    },
    undefined,
  );

  const parsed = parseStructuredOutput(result, (value) => flashcardsSchema.parse(value));
  const cards = parsed.cards.slice(0, count).map((card) => ({
    front: text(card.front, 500),
    back: text(card.back, 2_000),
    example: text(card.example, 1_000) || null,
    sourceRef: text(card.sourceRef, 80) || null,
  }));

  if (cards.length === 0) {
    throw serviceUnavailable('The AI Study Assistant could not create flashcards for this topic.');
  }

  return cards;
}

export async function generateIndependentQuiz(
  actor: Actor,
  course: { courseName: string; courseCode: string | null; academicYear: string; semester: number },
  studyTopic: string,
  options: {
    subtopic?: { title: string; description: string } | null;
    count: number;
    difficulty: StudyDifficulty;
    types: QuizQuestionKind[];
  },
): Promise<GeneratedQuizQuestion[]> {
  if (!geminiConfigured()) throw serviceUnavailable(aiNotConfiguredMessage());

  const count = Math.min(Math.max(Math.round(options.count), 3), 20);
  const types = [...new Set(options.types)].filter(
    (type): type is QuizQuestionKind =>
      type === 'mcq' || type === 'true_false' || type === 'short_answer',
  );
  const chosenTypes = types.length > 0 ? types : ['mcq'];

  const instructions = [
    options.subtopic
      ? `Focus on this subtopic of "${studyTopic}": ${options.subtopic.title}. ${options.subtopic.description}`
      : `Cover "${studyTopic}" broadly.`,
    `Create exactly ${count} questions at ${options.difficulty} difficulty.`,
    `Use only these question types: ${chosenTypes.join(', ')}.`,
    'For mcq: exactly four distinct options and a zero-based correctOptionIndex.',
    'For true_false: options must be ["True","False"] and correctOptionIndex must be 0 or 1.',
    'For short_answer: options must be [], and acceptedAnswers must contain 1-4 acceptable answers.',
    'Every question needs a concise explanation.',
  ].join('\n');

  const result = await runGeminiInteraction(
    {
      actor,
      materialId: undefined,
      operation: 'independent_quiz',
      systemInstruction: independentSystemInstruction(course, studyTopic),
      input: [{ type: 'text', text: instructions }],
      responseSchema: QUIZ_JSON_SCHEMA,
    },
    undefined,
  );

  const parsed = parseStructuredOutput(result, (value) => quizSchema.parse(value));
  const questions: GeneratedQuizQuestion[] = [];

  for (const item of parsed.questions) {
    if (questions.length >= count) break;
    const kind = item.kind;
    if (!chosenTypes.includes(kind)) continue;

    const question = text(item.question, 2_000);
    if (!question) continue;

    if (kind === 'mcq') {
      const opts = item.options.map((option) => text(option, 500)).filter(Boolean).slice(0, 4);
      if (opts.length < 2) continue;
      const index = Math.min(Math.max(0, item.correctOptionIndex ?? 0), opts.length - 1);
      questions.push({
        kind,
        question,
        options: opts,
        correctAnswer: { index },
        explanation: text(item.explanation, 2_000),
        sourceRef: text(item.sourceRef, 80) || null,
      });
      continue;
    }

    if (kind === 'true_false') {
      const index = item.correctOptionIndex === 1 ? 1 : 0;
      questions.push({
        kind,
        question,
        options: ['True', 'False'],
        correctAnswer: { index },
        explanation: text(item.explanation, 2_000),
        sourceRef: text(item.sourceRef, 80) || null,
      });
      continue;
    }

    const accepted = item.acceptedAnswers
      .map((answer) => text(answer, 500))
      .filter(Boolean)
      .slice(0, 4);
    if (accepted.length === 0) continue;
    questions.push({
      kind: 'short_answer',
      question,
      options: [],
      correctAnswer: { accepted },
      explanation: text(item.explanation, 2_000),
      sourceRef: text(item.sourceRef, 80) || null,
    });
  }

  if (questions.length === 0) {
    throw serviceUnavailable('The AI Study Assistant could not create a quiz for this topic.');
  }

  return questions;
}

/* -------------------------------------------------------------------------- */

export function aiNotConfiguredMessage(): string {
  return 'The AI Study Assistant is not configured yet. Ask an administrator to set GEMINI_API_KEY on the server.';
}

export type { GeminiInteractionResult };
export { isAppError };
