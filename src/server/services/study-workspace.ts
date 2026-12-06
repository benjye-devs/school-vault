/**
 * Persistence for the AI Learning System.
 *
 * Every write happens inside `withActor`, so PostgreSQL row-level security is
 * the final authority: the browser can never name a different learner, and a
 * session is only created for a material the caller may already read.
 *
 * The generative work lives in `study-ai.ts`; this module owns the database
 * shape, the spaced-repetition schedule, quiz scoring and the derived progress
 * report.
 */
import { z } from 'zod';
import type {
  Actor,
  Flashcard,
  FlashcardDeck,
  FlashcardDeckSummary,
  FlashcardReview,
  FlashcardReviewResult,
  Material,
  QuizAttempt,
  QuizAttemptSummary,
  QuizCorrectAnswer,
  QuizQuestionKind,
  QuizQuestionResult,
  StudyChatMessage,
  StudyDifficulty,
  StudyExplanation,
  StudyExplanationKind,
  StudyProgress,
  StudyProgressTopic,
  StudySessionSummary,
  StudySubtopic,
  StudyTerminology,
  StudyExample,
  StudyTopic,
  StudyWorkspace,
} from '@/lib/types';
import { badRequest, notFound } from '@/server/errors';
import { withActor } from '@/server/db/client';
import type { Db } from '@/server/db/client';
import { authoriseMaterialRead } from '@/server/services/materials';
import {
  answerStudyQuestion,
  generateExplanation,
  generateFlashcards,
  generateQuiz,
  generateTopicMap,
  materialFingerprint,
} from '@/server/services/study-ai';
import type { GeneratedExplanation, GeneratedQuizQuestion } from '@/server/services/study-ai';

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

interface Timestamped {
  created_at?: Date | string;
  updated_at?: Date | string;
}

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isoRequired(value: Date | string): string {
  return iso(value) as string;
}

/** jsonb columns arrive as objects from `pg`, but accept a string too. */
function json<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function number(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/* -------------------------------------------------------------------------- */
/* Sessions                                                                    */
/* -------------------------------------------------------------------------- */

interface SessionRow extends Timestamped {
  id: string;
  material_id: string | null;
  course_id: string;
  topic: string | null;
  difficulty: string;
  status: string;
  source_fingerprint: string | null;
  topics_generated_at: Date | string | null;
  last_activity_at: Date | string;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapSession(row: SessionRow): StudySessionSummary {
  return {
    id: row.id,
    materialId: row.material_id,
    courseId: row.course_id,
    topic: row.topic,
    difficulty: row.difficulty as StudyDifficulty | null,
    sourceFingerprint: row.source_fingerprint,
    topicsGeneratedAt: iso(row.topics_generated_at),
    lastActivityAt: isoRequired(row.last_activity_at),
    createdAt: isoRequired(row.created_at),
    updatedAt: isoRequired(row.updated_at),
  };
}

async function ensureSessionTx(
  tx: Db,
  actor: Actor,
  material: Material,
): Promise<SessionRow> {
  const fingerprint = materialFingerprint(material);
  const result = await tx.query<SessionRow>(
    `INSERT INTO public.study_sessions
       (profile_id, material_id, course_id, source_fingerprint)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (profile_id, material_id) DO UPDATE
       SET last_activity_at = now(),
           course_id = EXCLUDED.course_id,
           source_fingerprint = EXCLUDED.source_fingerprint
     RETURNING *`,
    [actor.id, material.id, material.courseId, fingerprint],
  );

  await tx.query(
    `INSERT INTO public.study_progress
       (profile_id, material_id, session_id, last_studied_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (profile_id, material_id) DO UPDATE
       SET session_id = EXCLUDED.session_id,
           last_studied_at = now()`,
    [actor.id, material.id, result.rows[0].id],
  );

  return result.rows[0];
}

export async function ensureStudySession(actor: Actor, materialId: string): Promise<StudySessionSummary> {
  const material = await authoriseMaterialRead(actor, materialId);
  const row = await withActor(actor.id, (tx) => ensureSessionTx(tx, actor, material));
  return mapSession(row);
}

async function loadSession(
  tx: Db,
  actor: Actor,
  materialId: string,
): Promise<SessionRow | null> {
  const result = await tx.query<SessionRow>(
    `SELECT * FROM public.study_sessions
      WHERE profile_id = $1 AND material_id = $2`,
    [actor.id, materialId],
  );
  return result.rows[0] ?? null;
}

/* -------------------------------------------------------------------------- */
/* Topics and explanations                                                     */
/* -------------------------------------------------------------------------- */

interface TopicRow {
  id: string;
  session_id: string;
  position: number;
  title: string;
  description: string;
  difficulty: string;
  learning_objectives: unknown;
  subtopics: unknown;
  source_refs: unknown;
  completed: boolean | null;
  last_viewed_at: Date | string | null;
}

interface ExplanationRow {
  id: string;
  topic_id: string;
  kind: string;
  content: string;
  terminology: unknown;
  real_world_examples: unknown;
  exam_points: unknown;
  summary: string | null;
  source_refs: unknown;
  created_at: Date | string;
}

function mapExplanation(row: ExplanationRow): StudyExplanation {
  return {
    id: row.id,
    topicId: row.topic_id,
    kind: row.kind as StudyExplanationKind,
    content: row.content,
    terminology: json<StudyTerminology[]>(row.terminology, []),
    realWorldExamples: json<StudyExample[]>(row.real_world_examples, []),
    examPoints: json<string[]>(row.exam_points, []),
    summary: row.summary,
    sourceRefs: json<string[]>(row.source_refs, []),
    createdAt: isoRequired(row.created_at),
  };
}

function mapTopic(row: TopicRow, overview: ExplanationRow | null): StudyTopic {
  return {
    id: row.id,
    sessionId: row.session_id,
    position: number(row.position),
    title: row.title,
    description: row.description,
    difficulty: row.difficulty as StudyDifficulty,
    learningObjectives: json<string[]>(row.learning_objectives, []),
    subtopics: json<StudySubtopic[]>(row.subtopics, []),
    sourceRefs: json<string[]>(row.source_refs, []),
    completed: row.completed ?? false,
    lastViewedAt: iso(row.last_viewed_at),
    overview: overview ? mapExplanation(overview) : null,
  };
}

async function listTopicsTx(
  tx: Db,
  actor: Actor,
  sessionId: string,
): Promise<StudyTopic[]> {
  const topics = await tx.query<TopicRow>(
    `SELECT t.id, t.session_id, t.position, t.title, t.description, t.difficulty,
            t.learning_objectives, t.subtopics, t.source_refs,
            p.completed, p.last_viewed_at
       FROM public.study_topics t
       LEFT JOIN public.study_topic_progress p
         ON p.topic_id = t.id AND p.profile_id = $1
      WHERE t.session_id = $2
      ORDER BY t.position ASC`,
    [actor.id, sessionId],
  );

  if (topics.rows.length === 0) return [];

  const overviews = await tx.query<ExplanationRow>(
    `SELECT e.id, e.topic_id, e.kind, e.content, e.terminology,
            e.real_world_examples, e.exam_points, e.summary, e.source_refs,
            e.created_at
       FROM public.study_explanations e
       JOIN public.study_topics t ON t.id = e.topic_id
      WHERE t.session_id = $1 AND e.profile_id = $2 AND e.kind = 'overview'`,
    [sessionId, actor.id],
  );
  const byTopic = new Map(overviews.rows.map((row) => [row.topic_id, row]));

  return topics.rows.map((row) => mapTopic(row, byTopic.get(row.id) ?? null));
}

export async function listTopics(actor: Actor, materialId: string): Promise<StudyTopic[]> {
  const material = await authoriseMaterialRead(actor, materialId);
  return withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);
    return listTopicsTx(tx, actor, session.id);
  });
}

async function persistTopicsTx(
  tx: Db,
  actor: Actor,
  material: Material,
  session: SessionRow,
  topics: Awaited<ReturnType<typeof generateTopicMap>>['topics'],
): Promise<void> {
  // A refresh replaces the topic map. Explanations cascade; decks keep their
  // cards and lose only the topic pointer because the FK is ON DELETE SET NULL.
  await tx.query('DELETE FROM public.study_topics WHERE session_id = $1', [session.id]);

  for (const [index, topic] of topics.entries()) {
    await tx.query(
      `INSERT INTO public.study_topics
         (session_id, profile_id, position, title, description, difficulty,
          learning_objectives, subtopics, source_refs)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb)`,
      [
        session.id,
        actor.id,
        index,
        topic.title,
        topic.description,
        topic.difficulty,
        JSON.stringify(topic.learningObjectives),
        JSON.stringify(topic.subtopics),
        JSON.stringify(topic.sourceRefs),
      ],
    );
  }

  await tx.query(
    `UPDATE public.study_sessions
        SET topics_generated_at = now(),
            source_fingerprint = $2,
            last_activity_at = now()
      WHERE id = $1`,
    [session.id, materialFingerprint(material)],
  );
}

/**
 * Generate and store the topic map.
 *
 * When a map already exists and `refresh` is false the stored map is returned
 * without spending a Gemini request, so opening the workspace repeatedly is
 * free.
 */
export async function refreshTopicMap(
  actor: Actor,
  materialId: string,
  options: { refresh?: boolean; section?: number | null; difficulty?: StudyDifficulty } = {},
): Promise<{ topics: StudyTopic[]; generated: boolean }> {
  const material = await authoriseMaterialRead(actor, materialId);

  const existing = await withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);
    const topics = await listTopicsTx(tx, actor, session.id);
    return { session, topics };
  });

  if (existing.topics.length > 0 && !options.refresh && !options.section) {
    return { topics: existing.topics, generated: false };
  }

  const map = await generateTopicMap(actor, material, {
    refresh: options.refresh ?? Boolean(options.section),
    section: options.section ?? null,
    difficulty: options.difficulty,
  });
  await withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);
    await persistTopicsTx(tx, actor, material, session, map.topics);
  });

  const topics = await withActor(actor.id, async (tx) => {
    const session = await loadSession(tx, actor, materialId);
    if (!session) return [];
    return listTopicsTx(tx, actor, session.id);
  });

  return { topics, generated: true };
}

async function requireTopic(
  tx: Db,
  actor: Actor,
  materialId: string,
  topicId: string,
): Promise<{ session: SessionRow; topic: TopicRow }> {
  const session = await loadSession(tx, actor, materialId);
  if (!session) throw notFound('That study topic could not be found.');

  const result = await tx.query<TopicRow>(
    `SELECT id, session_id, position, title, description, difficulty,
            learning_objectives, subtopics, source_refs,
            NULL::boolean AS completed, NULL::timestamptz AS last_viewed_at
       FROM public.study_topics
      WHERE id = $1 AND session_id = $2`,
    [topicId, session.id],
  );

  const topic = result.rows[0];
  if (!topic) throw notFound('That study topic could not be found.');
  return { session, topic };
}

export async function saveExplanation(
  actor: Actor,
  materialId: string,
  topicId: string,
  kind: StudyExplanationKind,
  options: { refresh?: boolean; section?: number | null; difficulty?: StudyDifficulty } = {},
): Promise<{ explanation: StudyExplanation; cached: boolean }> {
  const material = await authoriseMaterialRead(actor, materialId);

  if (!options.refresh && !options.section) {
    const stored = await withActor(actor.id, async (tx) => {
      const { topic } = await requireTopic(tx, actor, materialId, topicId);
      const result = await tx.query<ExplanationRow>(
        `SELECT * FROM public.study_explanations
          WHERE topic_id = $1 AND profile_id = $2 AND kind = $3`,
        [topic.id, actor.id, kind],
      );
      if (result.rows.length > 0) {
        await touchTopic(tx, actor, topic.id);
        return mapExplanation(result.rows[0]);
      }
      return null;
    });
    if (stored) return { explanation: stored, cached: true };
  }

  const topicInput = await withActor(actor.id, async (tx) => {
    const { topic } = await requireTopic(tx, actor, materialId, topicId);
    return {
      id: topic.id,
      title: topic.title,
      description: topic.description,
      learningObjectives: json<string[]>(topic.learning_objectives, []),
      subtopics: json<StudySubtopic[]>(topic.subtopics, []),
    };
  });

  const generated: GeneratedExplanation = await generateExplanation(
    actor,
    material,
    topicInput,
    kind,
    {
      refresh: options.refresh ?? true,
      section: options.section ?? null,
      difficulty: options.difficulty,
    },
  );

  const explanation = await withActor(actor.id, async (tx) => {
    const { topic } = await requireTopic(tx, actor, materialId, topicId);
    const result = await tx.query<ExplanationRow>(
      `INSERT INTO public.study_explanations
         (topic_id, profile_id, kind, content, terminology, real_world_examples,
          exam_points, summary, source_refs)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9::jsonb)
       ON CONFLICT (topic_id, profile_id, kind) DO UPDATE
         SET content = EXCLUDED.content,
             terminology = EXCLUDED.terminology,
             real_world_examples = EXCLUDED.real_world_examples,
             exam_points = EXCLUDED.exam_points,
             summary = EXCLUDED.summary,
             source_refs = EXCLUDED.source_refs,
             created_at = now()
       RETURNING *`,
      [
        topic.id,
        actor.id,
        kind,
        generated.content,
        JSON.stringify(generated.terminology),
        JSON.stringify(generated.realWorldExamples),
        JSON.stringify(generated.examPoints),
        generated.summary,
        JSON.stringify(generated.sourceRefs),
      ],
    );
    await touchTopic(tx, actor, topic.id);
    return mapExplanation(result.rows[0]);
  });

  return { explanation, cached: generated.cached };
}

async function touchTopic(tx: Db, actor: Actor, topicId: string): Promise<void> {
  await tx.query(
    `INSERT INTO public.study_topic_progress (profile_id, topic_id, completed, last_viewed_at)
     VALUES ($1, $2, false, now())
     ON CONFLICT (profile_id, topic_id) DO UPDATE SET last_viewed_at = now()`,
    [actor.id, topicId],
  );
}

export async function setTopicProgress(
  actor: Actor,
  materialId: string,
  topicId: string,
  completed: boolean,
): Promise<StudyProgressTopic> {
  await authoriseMaterialRead(actor, materialId);

  return withActor(actor.id, async (tx) => {
    const { session, topic } = await requireTopic(tx, actor, materialId, topicId);
    const result = await tx.query<{
      completed: boolean;
      last_viewed_at: Date | string;
      has_explanation: boolean;
    }>(
      `INSERT INTO public.study_topic_progress
         (profile_id, topic_id, completed, last_viewed_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (profile_id, topic_id) DO UPDATE
         SET completed = EXCLUDED.completed, last_viewed_at = now()
       RETURNING completed, last_viewed_at,
         EXISTS (
           SELECT 1 FROM public.study_explanations e
            WHERE e.topic_id = $2 AND e.profile_id = $1
         ) AS has_explanation`,
      [actor.id, topic.id, completed],
    );

    await syncProgressTx(tx, actor, session);

    const row = result.rows[0];
    return {
      topicId: topic.id,
      title: topic.title,
      difficulty: topic.difficulty as StudyDifficulty,
      completed: row.completed,
      lastViewedAt: iso(row.last_viewed_at),
      hasExplanation: row.has_explanation,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Flashcard decks                                                             */
/* -------------------------------------------------------------------------- */

const cardSchema = z.object({
  front: z.string().trim().min(1).max(500),
  back: z.string().trim().min(1).max(2_000),
  example: z.string().trim().max(1_000).nullable().optional(),
});

interface DeckRow extends Timestamped {
  id: string;
  session_id: string;
  material_id: string;
  topic_id: string | null;
  name: string;
  difficulty: string;
  card_count: number;
  due_count?: number;
  reviewed_count?: number;
  topic_title?: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface CardRow extends Timestamped {
  id: string;
  deck_id: string;
  position: number;
  front: string;
  back: string;
  example: string | null;
  source_ref: string | null;
  ease: number | string;
  interval_days: number;
  repetitions: number;
  due_at: Date | string;
  times_seen: number;
  times_correct: number;
  last_result: string | null;
  last_reviewed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapCard(row: CardRow): Flashcard {
  return {
    id: row.id,
    deckId: row.deck_id,
    position: number(row.position),
    front: row.front,
    back: row.back,
    example: row.example,
    sourceRef: row.source_ref,
    ease: number(row.ease),
    intervalDays: number(row.interval_days),
    repetitions: number(row.repetitions),
    dueAt: isoRequired(row.due_at),
    timesSeen: number(row.times_seen),
    timesCorrect: number(row.times_correct),
    lastResult: row.last_result as FlashcardReviewResult | null,
    lastReviewedAt: iso(row.last_reviewed_at),
    createdAt: isoRequired(row.created_at),
    updatedAt: isoRequired(row.updated_at),
  };
}

function mapDeck(row: DeckRow): FlashcardDeckSummary {
  return {
    id: row.id,
    sessionId: row.session_id,
    materialId: row.material_id,
    topicId: row.topic_id,
    topicTitle: row.topic_title ?? null,
    name: row.name,
    difficulty: row.difficulty as StudyDifficulty,
    cardCount: number(row.card_count),
    dueCount: number(row.due_count),
    reviewedCount: number(row.reviewed_count),
    createdAt: isoRequired(row.created_at),
    updatedAt: isoRequired(row.updated_at),
  };
}

async function listDecksTx(tx: Db, actor: Actor, sessionId: string): Promise<FlashcardDeckSummary[]> {
  const result = await tx.query<DeckRow>(
    `SELECT d.*, t.title AS topic_title,
            (SELECT count(*) FROM public.flashcards c WHERE c.deck_id = d.id) AS card_count,
            (SELECT count(*) FROM public.flashcards c
              WHERE c.deck_id = d.id AND c.due_at <= now()) AS due_count,
            (SELECT count(*) FROM public.flashcards c
              WHERE c.deck_id = d.id AND c.last_reviewed_at IS NOT NULL) AS reviewed_count
       FROM public.flashcard_decks d
       LEFT JOIN public.study_topics t ON t.id = d.topic_id
      WHERE d.session_id = $1 AND d.profile_id = $2
      ORDER BY d.updated_at DESC`,
    [sessionId, actor.id],
  );
  return result.rows.map(mapDeck);
}

export async function listDecks(actor: Actor, materialId: string): Promise<FlashcardDeckSummary[]> {
  const material = await authoriseMaterialRead(actor, materialId);
  return withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);
    return listDecksTx(tx, actor, session.id);
  });
}

export interface CreateDeckInput {
  name: string;
  difficulty: StudyDifficulty;
  topicId?: string | null;
  count: number;
  section?: number | null;
  /** Save a previewed deck verbatim instead of generating new cards. */
  cards?: Array<{ front: string; back: string; example?: string | null; sourceRef?: string | null }>;
}

/** Generate a deck preview without writing anything to the database. */
export async function previewFlashcards(
  actor: Actor,
  materialId: string,
  options: { difficulty: StudyDifficulty; topicId?: string | null; count: number; section?: number | null },
): Promise<Array<{ front: string; back: string; example: string | null; sourceRef: string | null }>> {
  const material = await authoriseMaterialRead(actor, materialId);

  const topic = options.topicId
    ? await withActor(actor.id, async (tx) => {
        const { topic: row } = await requireTopic(tx, actor, materialId, options.topicId as string);
        return { title: row.title, description: row.description };
      })
    : null;

  const generated = await generateFlashcards(actor, material, {
    topic,
    count: options.count,
    difficulty: options.difficulty,
    refresh: true,
    section: options.section ?? null,
  });

  return generated.cards;
}

export async function createDeck(
  actor: Actor,
  materialId: string,
  input: CreateDeckInput,
): Promise<FlashcardDeck> {
  const material = await authoriseMaterialRead(actor, materialId);
  const name = input.name.trim();
  if (!name) throw badRequest('Give the deck a name.');

  let cards = input.cards ?? null;

  if (!cards) {
    const topic = input.topicId
      ? await withActor(actor.id, async (tx) => {
          const { topic: row } = await requireTopic(tx, actor, materialId, input.topicId as string);
          return { title: row.title, description: row.description };
        })
      : null;

    const generated = await generateFlashcards(actor, material, {
      topic,
      count: input.count,
      difficulty: input.difficulty,
      refresh: true,
      section: input.section ?? null,
    });
    cards = generated.cards.map((card) => ({
      front: card.front,
      back: card.back,
      example: card.example,
      sourceRef: card.sourceRef,
    }));
  }

  const normalised = z
    .array(
      cardSchema.extend({
        sourceRef: z.string().trim().max(120).nullable().optional(),
      }),
    )
    .min(1)
    .max(50)
    .parse(cards);

  return withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);

    let topicId: string | null = null;
    if (input.topicId) {
      const { topic } = await requireTopic(tx, actor, materialId, input.topicId);
      topicId = topic.id;
    }

    const deckResult = await tx.query<DeckRow>(
      `INSERT INTO public.flashcard_decks
         (session_id, profile_id, material_id, topic_id, name, difficulty, card_count)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [session.id, actor.id, material.id, topicId, name, input.difficulty, normalised.length],
    );
    const deck = deckResult.rows[0];

    for (const [position, card] of normalised.entries()) {
      await tx.query(
        `INSERT INTO public.flashcards
           (deck_id, profile_id, position, front, back, example, source_ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          deck.id,
          actor.id,
          position,
          card.front,
          card.back,
          card.example ?? null,
          card.sourceRef ?? null,
        ],
      );
    }

    await tx.query(
      `UPDATE public.study_sessions SET last_activity_at = now() WHERE id = $1`,
      [session.id],
    );

    return loadDeckTx(tx, actor, deck.id);
  });
}

async function loadDeckTx(tx: Db, actor: Actor, deckId: string): Promise<FlashcardDeck> {
  const decks = await tx.query<DeckRow>(
    `SELECT d.*, t.title AS topic_title,
            (SELECT count(*) FROM public.flashcards c WHERE c.deck_id = d.id) AS card_count,
            (SELECT count(*) FROM public.flashcards c
              WHERE c.deck_id = d.id AND c.due_at <= now()) AS due_count,
            (SELECT count(*) FROM public.flashcards c
              WHERE c.deck_id = d.id AND c.last_reviewed_at IS NOT NULL) AS reviewed_count
       FROM public.flashcard_decks d
       LEFT JOIN public.study_topics t ON t.id = d.topic_id
      WHERE d.id = $1 AND d.profile_id = $2`,
    [deckId, actor.id],
  );
  const deck = decks.rows[0];
  if (!deck) throw notFound('That flashcard deck could not be found.');

  const cards = await tx.query<CardRow>(
    `SELECT * FROM public.flashcards WHERE deck_id = $1 ORDER BY position ASC`,
    [deck.id],
  );

  const history = await tx.query<{
    id: string;
    card_id: string;
    deck_id: string;
    result: string;
    previous_interval_days: number;
    new_interval_days: number;
    reviewed_at: Date | string;
  }>(
    `SELECT id, card_id, deck_id, result, previous_interval_days, new_interval_days, reviewed_at
       FROM public.flashcard_reviews
      WHERE deck_id = $1 AND profile_id = $2
      ORDER BY reviewed_at DESC
      LIMIT 100`,
    [deck.id, actor.id],
  );

  return {
    ...mapDeck(deck),
    cards: cards.rows.map(mapCard),
    history: history.rows.map(
      (row): FlashcardReview => ({
        id: row.id,
        cardId: row.card_id,
        deckId: row.deck_id,
        result: row.result as FlashcardReviewResult,
        previousIntervalDays: number(row.previous_interval_days),
        newIntervalDays: number(row.new_interval_days),
        reviewedAt: isoRequired(row.reviewed_at),
      }),
    ),
  };
}

export async function getDeck(
  actor: Actor,
  materialId: string,
  deckId: string,
): Promise<FlashcardDeck> {
  await authoriseMaterialRead(actor, materialId);
  return withActor(actor.id, (tx) => loadDeckTx(tx, actor, deckId));
}

export async function renameDeck(
  actor: Actor,
  materialId: string,
  deckId: string,
  name: string,
): Promise<FlashcardDeckSummary> {
  await authoriseMaterialRead(actor, materialId);
  const cleaned = name.trim();
  if (!cleaned) throw badRequest('Give the deck a name.');

  return withActor(actor.id, async (tx) => {
    const result = await tx.query<DeckRow>(
      `UPDATE public.flashcard_decks
          SET name = $3
        WHERE id = $1 AND profile_id = $2
        RETURNING *`,
      [deckId, actor.id, cleaned],
    );
    if (result.rows.length === 0) throw notFound('That flashcard deck could not be found.');
    const deck = await loadDeckTx(tx, actor, deckId);
    return mapDeck({ ...result.rows[0], card_count: deck.cardCount, due_count: deck.dueCount, reviewed_count: deck.reviewedCount });
  });
}

export async function deleteDeck(actor: Actor, materialId: string, deckId: string): Promise<void> {
  await authoriseMaterialRead(actor, materialId);
  await withActor(actor.id, async (tx) => {
    const result = await tx.query(
      `DELETE FROM public.flashcard_decks WHERE id = $1 AND profile_id = $2`,
      [deckId, actor.id],
    );
    if (result.rowCount === 0) throw notFound('That flashcard deck could not be found.');
  });
}

export async function updateCard(
  actor: Actor,
  materialId: string,
  deckId: string,
  cardId: string,
  input: { front?: string; back?: string; example?: string | null },
): Promise<Flashcard> {
  await authoriseMaterialRead(actor, materialId);

  const patch: string[] = [];
  const params: unknown[] = [cardId, deckId, actor.id];
  const add = (column: string, value: unknown): void => {
    params.push(value);
    patch.push(`${column} = $${params.length}`);
  };

  if (input.front !== undefined) {
    const front = input.front.trim();
    if (!front) throw badRequest('A flashcard needs a front.');
    if (front.length > 500) throw badRequest('The front of a flashcard must be 500 characters or fewer.');
    add('front', front);
  }
  if (input.back !== undefined) {
    const back = input.back.trim();
    if (!back) throw badRequest('A flashcard needs a back.');
    if (back.length > 2_000) throw badRequest('The back of a flashcard must be 2,000 characters or fewer.');
    add('back', back);
  }
  if (input.example !== undefined) {
    add('example', input.example?.trim() || null);
  }

  if (patch.length === 0) throw badRequest('There is nothing to update.');

  return withActor(actor.id, async (tx) => {
    const result = await tx.query<CardRow>(
      `UPDATE public.flashcards
          SET ${patch.join(', ')}
        WHERE id = $1 AND deck_id = $2 AND profile_id = $3
        RETURNING *`,
      params,
    );
    if (result.rows.length === 0) throw notFound('That flashcard could not be found.');
    return mapCard(result.rows[0]);
  });
}

export async function deleteCard(
  actor: Actor,
  materialId: string,
  deckId: string,
  cardId: string,
): Promise<void> {
  await authoriseMaterialRead(actor, materialId);
  await withActor(actor.id, async (tx) => {
    const result = await tx.query(
      `DELETE FROM public.flashcards WHERE id = $1 AND deck_id = $2 AND profile_id = $3`,
      [cardId, deckId, actor.id],
    );
    if (result.rowCount === 0) throw notFound('That flashcard could not be found.');
    await tx.query(
      `UPDATE public.flashcard_decks
          SET card_count = (SELECT count(*) FROM public.flashcards WHERE deck_id = $1)
        WHERE id = $1 AND profile_id = $2`,
      [deckId, actor.id],
    );
  });
}

/* -------------------------------------------------------------------------- */
/* Spaced repetition                                                           */
/* -------------------------------------------------------------------------- */

interface Schedule {
  ease: number;
  intervalDays: number;
  repetitions: number;
  dueAt: Date;
}

/** A small SM-2 variant: three grades, bounded ease, short relearn step. */
export function scheduleReview(
  card: { ease: number; intervalDays: number; repetitions: number },
  result: FlashcardReviewResult,
  now = new Date(),
): Schedule {
  const ease = Math.min(Math.max(card.ease, 1.3), 3);
  let nextEase = ease;
  let intervalDays = card.intervalDays;
  let repetitions = card.repetitions;
  let dueAt: Date;

  if (result === 'didnt_know') {
    nextEase = Math.max(1.3, ease - 0.2);
    intervalDays = 0;
    repetitions = 0;
    dueAt = new Date(now.getTime() + 10 * 60 * 1000);
  } else if (result === 'almost') {
    nextEase = Math.max(1.3, ease - 0.05);
    intervalDays = Math.max(1, Math.round(intervalDays * 1.2));
    dueAt = new Date(now.getTime() + intervalDays * 24 * 60 * 60 * 1000);
  } else {
    nextEase = Math.min(3, ease + 0.1);
    repetitions += 1;
    if (repetitions === 1) intervalDays = 1;
    else if (repetitions === 2) intervalDays = 3;
    else intervalDays = Math.max(1, Math.round(Math.max(intervalDays, 1) * nextEase));
    dueAt = new Date(now.getTime() + intervalDays * 24 * 60 * 60 * 1000);
  }

  return { ease: nextEase, intervalDays, repetitions, dueAt };
}

export async function reviewCard(
  actor: Actor,
  materialId: string,
  deckId: string,
  cardId: string,
  result: FlashcardReviewResult,
): Promise<{ card: Flashcard; review: FlashcardReview; progress: StudyProgress }> {
  const material = await authoriseMaterialRead(actor, materialId);

  return withActor(actor.id, async (tx) => {
    const cards = await tx.query<CardRow>(
      `SELECT * FROM public.flashcards
        WHERE id = $1 AND deck_id = $2 AND profile_id = $3`,
      [cardId, deckId, actor.id],
    );
    const card = cards.rows[0];
    if (!card) throw notFound('That flashcard could not be found.');

    const current = mapCard(card);
    const schedule = scheduleReview(current, result);
    const wasCorrect = result === 'knew';

    const updated = await tx.query<CardRow>(
      `UPDATE public.flashcards
          SET ease = $4,
              interval_days = $5,
              repetitions = $6,
              due_at = $7,
              times_seen = times_seen + 1,
              times_correct = times_correct + $8,
              last_result = $9,
              last_reviewed_at = now()
        WHERE id = $1 AND deck_id = $2 AND profile_id = $3
        RETURNING *`,
      [
        cardId,
        deckId,
        actor.id,
        schedule.ease,
        schedule.intervalDays,
        schedule.repetitions,
        schedule.dueAt,
        wasCorrect ? 1 : 0,
        result,
      ],
    );

    const review = await tx.query<{
      id: string;
      card_id: string;
      deck_id: string;
      result: string;
      previous_interval_days: number;
      new_interval_days: number;
      reviewed_at: Date | string;
    }>(
      `INSERT INTO public.flashcard_reviews
         (card_id, deck_id, profile_id, result, previous_interval_days, new_interval_days)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, card_id, deck_id, result, previous_interval_days,
                 new_interval_days, reviewed_at`,
      [cardId, deckId, actor.id, result, current.intervalDays, schedule.intervalDays],
    );

    const session = await loadSession(tx, actor, materialId);
    if (session) await syncProgressTx(tx, actor, session);

    const progress = await buildProgressTx(tx, actor, material.id, session?.id ?? null);
    return {
      card: mapCard(updated.rows[0]),
      review: {
        id: review.rows[0].id,
        cardId: review.rows[0].card_id,
        deckId: review.rows[0].deck_id,
        result: review.rows[0].result as FlashcardReviewResult,
        previousIntervalDays: number(review.rows[0].previous_interval_days),
        newIntervalDays: number(review.rows[0].new_interval_days),
        reviewedAt: isoRequired(review.rows[0].reviewed_at),
      },
      progress,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Quizzes                                                                     */
/* -------------------------------------------------------------------------- */

interface AttemptRow {
  id: string;
  session_id: string;
  material_id: string;
  topic_id: string | null;
  difficulty: string;
  question_types: unknown;
  question_count: number;
  score: number | null;
  max_score: number;
  status: string;
  started_at: Date | string;
  completed_at: Date | string | null;
  topic_title?: string | null;
}

interface QuestionRow {
  id: string;
  attempt_id: string;
  position: number;
  kind: string;
  question: string;
  options: unknown;
  correct_answer: unknown;
  explanation: string;
  source_ref: string | null;
  student_answer: unknown;
  is_correct: boolean | null;
}

function mapAttempt(row: AttemptRow): QuizAttemptSummary {
  return {
    id: row.id,
    sessionId: row.session_id,
    materialId: row.material_id,
    topicId: row.topic_id,
    topicTitle: row.topic_title ?? null,
    difficulty: row.difficulty as StudyDifficulty,
    questionTypes: json<QuizQuestionKind[]>(row.question_types, ['mcq']),
    questionCount: number(row.question_count),
    score: row.score === null ? null : number(row.score),
    maxScore: number(row.max_score),
    status: row.status as 'in_progress' | 'submitted',
    startedAt: isoRequired(row.started_at),
    completedAt: iso(row.completed_at),
  };
}

export interface CreateQuizInput {
  difficulty: StudyDifficulty;
  count: number;
  types: QuizQuestionKind[];
  topicId?: string | null;
  section?: number | null;
}

export async function createQuizAttempt(
  actor: Actor,
  materialId: string,
  input: CreateQuizInput,
): Promise<QuizAttemptSummary> {
  const material = await authoriseMaterialRead(actor, materialId);

  const topic = input.topicId
    ? await withActor(actor.id, async (tx) => {
        const { topic: row } = await requireTopic(tx, actor, materialId, input.topicId as string);
        return { id: row.id, title: row.title, description: row.description };
      })
    : null;

  const questions = await generateQuiz(actor, material, {
    topic: topic ? { title: topic.title, description: topic.description } : null,
    count: input.count,
    difficulty: input.difficulty,
    types: input.types,
    section: input.section ?? null,
  });

  const usedTypes = [...new Set(questions.map((question) => question.kind))];

  return withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);
    const attempt = await tx.query<AttemptRow>(
      `INSERT INTO public.quiz_attempts
         (session_id, profile_id, material_id, topic_id, difficulty, question_types,
          question_count, max_score)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       RETURNING *`,
      [
        session.id,
        actor.id,
        material.id,
        topic?.id ?? null,
        input.difficulty,
        JSON.stringify(usedTypes),
        questions.length,
        questions.length,
      ],
    );

    const attemptId = attempt.rows[0].id;
    for (const [position, question] of questions.entries()) {
      await tx.query(
        `INSERT INTO public.quiz_attempt_questions
           (attempt_id, profile_id, position, kind, question, options,
            correct_answer, explanation, source_ref)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
        [
          attemptId,
          actor.id,
          position,
          question.kind,
          question.question,
          JSON.stringify(question.options),
          JSON.stringify(question.correctAnswer),
          question.explanation,
          question.sourceRef,
        ],
      );
    }

    await tx.query(
      `UPDATE public.study_sessions SET last_activity_at = now() WHERE id = $1`,
      [session.id],
    );

    return mapAttempt({
      ...attempt.rows[0],
      topic_title: topic?.title ?? null,
    });
  });
}

function publicQuestion(row: QuestionRow): QuizQuestionResult {
  return {
    id: row.id,
    position: number(row.position),
    kind: row.kind as QuizQuestionKind,
    question: row.question,
    options: json<string[]>(row.options, []),
    sourceRef: row.source_ref,
    explanation: '',
    correctAnswer: {},
    studentAnswer: null,
    isCorrect: null,
  };
}

function answeredQuestion(row: QuestionRow): QuizQuestionResult {
  return {
    ...publicQuestion(row),
    explanation: row.explanation,
    correctAnswer: json<QuizCorrectAnswer>(row.correct_answer, {}),
    studentAnswer: json<QuizCorrectAnswer | null>(row.student_answer, null),
    isCorrect: row.is_correct,
  };
}

/** Load an attempt. Correct answers are withheld until it is submitted. */
export async function getQuizAttempt(
  actor: Actor,
  materialId: string,
  attemptId: string,
): Promise<QuizAttempt> {
  await authoriseMaterialRead(actor, materialId);

  return withActor(actor.id, async (tx) => {
    const attempts = await tx.query<AttemptRow>(
      `SELECT a.*, t.title AS topic_title
         FROM public.quiz_attempts a
         LEFT JOIN public.study_topics t ON t.id = a.topic_id
        WHERE a.id = $1 AND a.profile_id = $2 AND a.material_id = $3`,
      [attemptId, actor.id, materialId],
    );
    const attempt = attempts.rows[0];
    if (!attempt) throw notFound('That quiz could not be found.');

    const questions = await tx.query<QuestionRow>(
      `SELECT * FROM public.quiz_attempt_questions
        WHERE attempt_id = $1
        ORDER BY position ASC`,
      [attemptId],
    );

    const submitted = attempt.status === 'submitted';
    return {
      ...mapAttempt(attempt),
      questions: questions.rows.map((row) => (submitted ? answeredQuestion(row) : publicQuestion(row))),
    };
  });
}

export interface QuizAnswerInput {
  questionId: string;
  answer: QuizCorrectAnswer;
}

function normaliseAnswer(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isAnswerCorrect(question: QuestionRow, answer: QuizCorrectAnswer): boolean {
  const correct = json<QuizCorrectAnswer>(question.correct_answer, {});

  if (question.kind === 'short_answer') {
    const supplied = normaliseAnswer(answer.text ?? '');
    if (!supplied) return false;
    return (correct.accepted ?? []).some((candidate) => {
      const expected = normaliseAnswer(candidate);
      return expected.length > 0 && (supplied === expected || supplied.includes(expected));
    });
  }

  return typeof answer.index === 'number' && answer.index === correct.index;
}

export async function submitQuizAttempt(
  actor: Actor,
  materialId: string,
  attemptId: string,
  answers: QuizAnswerInput[],
): Promise<QuizAttempt> {
  await authoriseMaterialRead(actor, materialId);

  return withActor(actor.id, async (tx) => {
    const attempts = await tx.query<AttemptRow>(
      `SELECT * FROM public.quiz_attempts
        WHERE id = $1 AND profile_id = $2 AND material_id = $3`,
      [attemptId, actor.id, materialId],
    );
    const attempt = attempts.rows[0];
    if (!attempt) throw notFound('That quiz could not be found.');
    if (attempt.status === 'submitted') {
      throw badRequest('This quiz has already been submitted.');
    }

    const questions = await tx.query<QuestionRow>(
      `SELECT * FROM public.quiz_attempt_questions
        WHERE attempt_id = $1
        ORDER BY position ASC`,
      [attemptId],
    );
    const byId = new Map(questions.rows.map((row) => [row.id, row]));
    const seen = new Set<string>();
    let score = 0;

    for (const answer of answers) {
      if (seen.has(answer.questionId)) {
        throw badRequest('Each question can only be answered once.');
      }
      const question = byId.get(answer.questionId);
      if (!question) throw badRequest('That answer does not belong to this quiz.');
      seen.add(answer.questionId);

      const correct = isAnswerCorrect(question, answer.answer);
      if (correct) score += 1;

      await tx.query(
        `UPDATE public.quiz_attempt_questions
            SET student_answer = $3::jsonb, is_correct = $4, answered_at = now()
          WHERE id = $1 AND attempt_id = $2`,
        [question.id, attemptId, JSON.stringify(answer.answer), correct],
      );
    }

    await tx.query(
      `UPDATE public.quiz_attempts
          SET score = $3, max_score = $4, status = 'submitted', completed_at = now()
        WHERE id = $1 AND profile_id = $2`,
      [attemptId, actor.id, score, questions.rows.length],
    );

    const session = await loadSession(tx, actor, materialId);
    if (session) await syncProgressTx(tx, actor, session);

    const submittedAttempts = await tx.query<AttemptRow>(
      `SELECT a.*, t.title AS topic_title
         FROM public.quiz_attempts a
         LEFT JOIN public.study_topics t ON t.id = a.topic_id
        WHERE a.id = $1 AND a.profile_id = $2`,
      [attemptId, actor.id],
    );
    const final = submittedAttempts.rows[0];

    const answered = await tx.query<QuestionRow>(
      `SELECT * FROM public.quiz_attempt_questions
        WHERE attempt_id = $1 ORDER BY position ASC`,
      [attemptId],
    );

    return {
      ...mapAttempt(final),
      questions: answered.rows.map(answeredQuestion),
    };
  });
}

export async function listQuizAttempts(
  actor: Actor,
  materialId: string,
  limit = 20,
): Promise<QuizAttemptSummary[]> {
  const material = await authoriseMaterialRead(actor, materialId);
  return withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);
    const result = await tx.query<AttemptRow>(
      `SELECT a.*, t.title AS topic_title
         FROM public.quiz_attempts a
         LEFT JOIN public.study_topics t ON t.id = a.topic_id
        WHERE a.session_id = $1 AND a.profile_id = $2
        ORDER BY a.started_at DESC
        LIMIT $3`,
      [session.id, actor.id, limit],
    );
    return result.rows.map(mapAttempt);
  });
}

/* -------------------------------------------------------------------------- */
/* Chat                                                                        */
/* -------------------------------------------------------------------------- */

interface ChatRow {
  id: string;
  role: string;
  content: string;
  lecture_content: string | null;
  extra_context: string | null;
  source_refs: unknown;
  created_at: Date | string;
}

function mapChat(row: ChatRow): StudyChatMessage {
  return {
    id: row.id,
    role: row.role as 'user' | 'assistant',
    content: row.content,
    lectureContent: row.lecture_content,
    extraContext: row.extra_context,
    sourceRefs: json<string[]>(row.source_refs, []),
    createdAt: isoRequired(row.created_at),
  };
}

export async function listChatMessages(
  actor: Actor,
  materialId: string,
  limit = 50,
): Promise<StudyChatMessage[]> {
  const material = await authoriseMaterialRead(actor, materialId);
  return withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);
    const result = await tx.query<ChatRow>(
      `SELECT * FROM public.study_chat_messages
        WHERE session_id = $1 AND profile_id = $2
        ORDER BY created_at ASC
        LIMIT $3`,
      [session.id, actor.id, limit],
    );
    return result.rows.map(mapChat);
  });
}

export async function askStudyChat(
  actor: Actor,
  materialId: string,
  question: string,
  options: { section?: number | null } = {},
): Promise<{ messages: StudyChatMessage[]; answer: StudyChatMessage }> {
  const material = await authoriseMaterialRead(actor, materialId);

  const history = await withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);
    const rows = await tx.query<ChatRow>(
      `SELECT role, content FROM public.study_chat_messages
        WHERE session_id = $1 AND profile_id = $2
        ORDER BY created_at DESC
        LIMIT 8`,
      [session.id, actor.id],
    );
    return rows.rows
      .reverse()
      .map((row) => ({ role: row.role as 'user' | 'assistant', content: row.content }));
  });

  const generated = await answerStudyQuestion(actor, material, history, question, {
    section: options.section ?? null,
  });

  return withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);
    await tx.query(
      `INSERT INTO public.study_chat_messages
         (session_id, profile_id, role, content)
       VALUES ($1, $2, 'user', $3)`,
      [session.id, actor.id, question],
    );

    const inserted = await tx.query<ChatRow>(
      `INSERT INTO public.study_chat_messages
         (session_id, profile_id, role, content, lecture_content,
          extra_context, source_refs)
       VALUES ($1, $2, 'assistant', $3, $4, $5, $6::jsonb)
       RETURNING *`,
      [
        session.id,
        actor.id,
        generated.lectureAnswer,
        generated.lectureAnswer,
        generated.extraContext,
        JSON.stringify(generated.sourceRefs),
      ],
    );

    await tx.query(
      `UPDATE public.study_sessions SET last_activity_at = now() WHERE id = $1`,
      [session.id],
    );

    const recent = await tx.query<ChatRow>(
      `SELECT * FROM public.study_chat_messages
        WHERE session_id = $1 AND profile_id = $2
        ORDER BY created_at DESC
        LIMIT 2`,
      [session.id, actor.id],
    );

    return {
      messages: recent.rows.reverse().map(mapChat),
      answer: mapChat(inserted.rows[0]),
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Progress                                                                    */
/* -------------------------------------------------------------------------- */

async function syncProgressTx(tx: Db, actor: Actor, session: SessionRow): Promise<void> {
  const topicsStudied = await tx.query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM public.study_topic_progress p
       JOIN public.study_topics t ON t.id = p.topic_id
      WHERE t.session_id = $1 AND p.profile_id = $2 AND p.completed`,
    [session.id, actor.id],
  );

  const reviews = await tx.query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM public.flashcard_reviews r
       JOIN public.flashcard_decks d ON d.id = r.deck_id
      WHERE d.session_id = $1 AND r.profile_id = $2`,
    [session.id, actor.id],
  );

  const quizzes = await tx.query<{ count: number; average: number | null }>(
    `SELECT count(*)::int AS count,
            avg(CASE WHEN max_score > 0 THEN score::numeric / max_score * 100 ELSE 0 END) AS average
       FROM public.quiz_attempts
      WHERE session_id = $1 AND profile_id = $2 AND status = 'submitted'`,
    [session.id, actor.id],
  );

  await tx.query(
    `UPDATE public.study_progress
        SET topics_studied = $3,
            flashcards_reviewed = $4,
            quizzes_taken = $5,
            quiz_average = $6,
            last_studied_at = now()
      WHERE profile_id = $1 AND session_id = $2`,
    [
      actor.id,
      session.id,
      number(topicsStudied.rows[0]?.count),
      number(reviews.rows[0]?.count),
      number(quizzes.rows[0]?.count),
      number(quizzes.rows[0]?.average),
    ],
  );
}

async function buildProgressTx(
  tx: Db,
  actor: Actor,
  materialId: string,
  sessionId: string | null,
): Promise<StudyProgress> {
  if (!sessionId) {
    return {
      topicsTotal: 0,
      topicsStudied: 0,
      cardsTotal: 0,
      cardsDue: 0,
      cardsReviewed: 0,
      quizzesTaken: 0,
      quizAverage: 0,
      lastStudiedAt: null,
      decks: [],
      topics: [],
      recentQuizzes: [],
    };
  }

  const topics = await tx.query<{
    id: string;
    title: string;
    difficulty: string;
    completed: boolean | null;
    last_viewed_at: Date | string | null;
    has_explanation: boolean;
  }>(
    `SELECT t.id, t.title, t.difficulty, p.completed, p.last_viewed_at,
            EXISTS (
              SELECT 1 FROM public.study_explanations e
               WHERE e.topic_id = t.id AND e.profile_id = $1
            ) AS has_explanation
       FROM public.study_topics t
       LEFT JOIN public.study_topic_progress p
         ON p.topic_id = t.id AND p.profile_id = $1
      WHERE t.session_id = $2
      ORDER BY t.position ASC`,
    [actor.id, sessionId],
  );

  const cards = await tx.query<{ total: number; due: number; reviewed: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE c.due_at <= now())::int AS due,
            count(*) FILTER (WHERE c.last_reviewed_at IS NOT NULL)::int AS reviewed
       FROM public.flashcards c
       JOIN public.flashcard_decks d ON d.id = c.deck_id
      WHERE d.session_id = $1 AND c.profile_id = $2`,
    [sessionId, actor.id],
  );

  const quizzes = await tx.query<AttemptRow>(
    `SELECT a.*, t.title AS topic_title
       FROM public.quiz_attempts a
       LEFT JOIN public.study_topics t ON t.id = a.topic_id
      WHERE a.session_id = $1 AND a.profile_id = $2
      ORDER BY a.started_at DESC
      LIMIT 10`,
    [sessionId, actor.id],
  );

  const decks = await listDecksTx(tx, actor, sessionId);

  const submitted = quizzes.rows.filter((row) => row.status === 'submitted');
  const quizAverage =
    submitted.length === 0
      ? 0
      : submitted.reduce(
          (sum, row) => sum + (number(row.max_score) > 0 ? (number(row.score) / number(row.max_score)) * 100 : 0),
          0,
        ) / submitted.length;

  const studied = topics.rows.filter((row) => row.completed).length;

  const progressRow = await tx.query<{ last_studied_at: Date | string }>(
    `SELECT last_studied_at FROM public.study_progress
      WHERE profile_id = $1 AND material_id = $2`,
    [actor.id, materialId],
  );

  return {
    topicsTotal: topics.rows.length,
    topicsStudied: studied,
    cardsTotal: number(cards.rows[0]?.total),
    cardsDue: number(cards.rows[0]?.due),
    cardsReviewed: number(cards.rows[0]?.reviewed),
    quizzesTaken: submitted.length,
    quizAverage: Math.round(quizAverage * 10) / 10,
    lastStudiedAt: iso(progressRow.rows[0]?.last_studied_at),
    decks,
    topics: topics.rows.map((row) => ({
      topicId: row.id,
      title: row.title,
      difficulty: row.difficulty as StudyDifficulty,
      completed: row.completed ?? false,
      lastViewedAt: iso(row.last_viewed_at),
      hasExplanation: row.has_explanation,
    })),
    recentQuizzes: quizzes.rows.map(mapAttempt),
  };
}

export async function getProgress(actor: Actor, materialId: string): Promise<StudyProgress> {
  const material = await authoriseMaterialRead(actor, materialId);
  return withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);
    return buildProgressTx(tx, actor, material.id, session.id);
  });
}

/* -------------------------------------------------------------------------- */
/* Workspace                                                                   */
/* -------------------------------------------------------------------------- */

export async function getStudyWorkspace(actor: Actor, materialId: string): Promise<StudyWorkspace> {
  const material = await authoriseMaterialRead(actor, materialId);

  return withActor(actor.id, async (tx) => {
    const session = await ensureSessionTx(tx, actor, material);
    const [topics, decks, progress] = [
      await listTopicsTx(tx, actor, session.id),
      await listDecksTx(tx, actor, session.id),
      await buildProgressTx(tx, actor, material.id, session.id),
    ];

    return {
      session: mapSession(session),
      topics,
      decks,
      progress,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Exported internals for independent study hub                               */
/* -------------------------------------------------------------------------- */

export {
  mapSession,
  ensureSessionTx,
  loadSession,
  listTopicsTx,
  listDecksTx,
  buildProgressTx,
  mapExplanation,
  mapDeck,
  mapCard,
  mapAttempt,
  mapChat,
  publicQuestion,
  answeredQuestion,
  syncProgressTx,
  json,
  number,
};
export type {
  SessionRow,
  TopicRow,
  ExplanationRow,
  DeckRow,
  CardRow,
  AttemptRow,
  QuestionRow,
  ChatRow,
};
