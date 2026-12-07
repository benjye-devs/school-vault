/**
 * AI Study Hub — Independent Learning Service
 *
 * Provides topic-based study sessions that do not require uploaded materials.
 * Reuses the existing Gemini integration (`study-ai.ts`) and database
 * persistence/SM-2/quiz scoring helpers (`study-workspace.ts`) by creating
 * `study_sessions`, `flashcard_decks`, `quiz_attempts`, and `study_progress`
 * rows with `material_id = NULL`.
 */

import { z } from 'zod';
import type {
  Actor,
  Course,
  Flashcard,
  FlashcardDeck,
  FlashcardDeckSummary,
  FlashcardReview,
  FlashcardReviewResult,
  QuizAttempt,
  QuizAttemptSummary,
  QuizCorrectAnswer,
  QuizQuestionKind,
  StudyChatMessage,
  StudyDifficulty,
  StudyExplanation,
  StudyExplanationKind,
  StudyProgress,
  StudyProgressTopic,
  StudySessionSummary,
  StudyWorkspace,
} from '@/lib/types';
import { badRequest, forbidden, notFound } from '@/server/errors';
import { withActor, type Db } from '@/server/db/client';
import { getMyCourse } from '@/server/services/catalog';
import {
  answerIndependentStudyQuestion,
  generateIndependentExplanation,
  generateIndependentFlashcards,
  generateIndependentQuiz,
  generateTopicsForIndependent,
} from '@/server/services/study-ai';
import {
  answeredQuestion,
  isAnswerCorrect,
  json,
  listDecksTx,
  listTopicsTx,
  mapAttempt,
  mapCard,
  mapChat,
  mapDeck,
  mapExplanation,
  mapSession,
  publicQuestion,
  scheduleReview,
  syncProgressTx,
  type AttemptRow,
  type CardRow,
  type ChatRow,
  type DeckRow,
  type ExplanationRow,
  type QuestionRow,
  type SessionRow,
  type TopicRow,
} from '@/server/services/study-workspace';

export interface IndependentSessionInput {
  courseId: string;
  topic: string;
  difficulty?: StudyDifficulty;
}

export interface IndependentSessionResult {
  sessionId: string;
}

export interface RecentStudySessionItem {
  id: string;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  materialId: string | null;
  materialTitle: string | null;
  topic: string;
  difficulty: StudyDifficulty | null;
  updatedAt: string;
  type: 'independent' | 'material';
}

export interface IndependentTopicSummary {
  id: string;
  sessionId: string | null;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  topic: string;
  difficulty: StudyDifficulty;
  explanationsCount: number;
  flashcardDecksCount: number;
  quizAttemptsCount: number;
  lastStudiedAt: string;
  createdAt: string;
}

export interface IndependentWorkspaceResponse extends StudyWorkspace {
  courseName: string;
  courseCode: string | null;
}

const cardSchema = z.object({
  front: z.string().trim().min(1).max(500),
  back: z.string().trim().min(1).max(2_000),
  example: z.string().trim().max(1_000).nullable().optional(),
  sourceRef: z.string().trim().max(120).nullable().optional(),
});

async function assertCourseAccess(actor: Actor, courseId: string): Promise<Course> {
  const course = await getMyCourse(actor, courseId);
  if (!course) throw notFound('That course is not available to your account.');
  if (course.status !== 'active') throw forbidden('This course is archived.');
  return course;
}

function normaliseDifficulty(value: unknown, fallback: StudyDifficulty = 'medium'): StudyDifficulty {
  return value === 'easy' || value === 'medium' || value === 'hard' ? value : fallback;
}

function cleanText(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isoRequired(value: Date | string): string {
  return iso(value) as string;
}

const uuidSchema = z.string().uuid();

function assertUuid(value: string, label: string): string {
  if (!uuidSchema.safeParse(value).success) {
    throw badRequest(`Invalid ${label} identifier.`);
  }
  return value;
}

async function requireIndependentSession(
  tx: Db,
  actor: Actor,
  sessionId: string,
): Promise<SessionRow & { course_name: string; course_code: string | null; academic_year: string; semester: number }> {
  assertUuid(sessionId, 'study session');
  const result = await tx.query<
    SessionRow & { course_name: string; course_code: string | null; academic_year: string; semester: number }
  >(
    `SELECT s.*, c.course_name, c.course_code, c.academic_year, c.semester
       FROM public.study_sessions s
       JOIN public.courses c ON c.id = s.course_id
      WHERE s.id = $1 AND s.profile_id = $2 AND s.material_id IS NULL`,
    [sessionId, actor.id],
  );
  const row = result.rows[0];
  if (!row) throw notFound('That study session could not be found.');
  return row;
}

async function requireIndependentTopic(
  tx: Db,
  actor: Actor,
  sessionId: string,
  topicId: string,
): Promise<{
  session: SessionRow & { course_name: string; course_code: string | null; academic_year: string; semester: number };
  topic: TopicRow;
}> {
  assertUuid(topicId, 'study topic');
  const session = await requireIndependentSession(tx, actor, sessionId);
  const result = await tx.query<TopicRow>(
    `SELECT id, session_id, position, title, description, difficulty,
            learning_objectives, subtopics, source_refs,
            NULL::boolean AS completed, NULL::timestamptz AS last_viewed_at
       FROM public.study_topics
      WHERE id = $1 AND session_id = $2 AND profile_id = $3`,
    [topicId, session.id, actor.id],
  );
  const topic = result.rows[0];
  if (!topic) throw notFound('That study topic could not be found.');
  return { session, topic };
}

async function bumpIndependentTopicCounterTx(
  tx: Db,
  actor: Actor,
  courseId: string,
  topic: string | null,
  counter: 'explanations' | 'flashcard_decks' | 'quiz_attempts',
): Promise<void> {
  if (!topic) return;
  const column =
    counter === 'explanations'
      ? 'explanations_count'
      : counter === 'flashcard_decks'
        ? 'flashcard_decks_count'
        : 'quiz_attempts_count';

  await tx.query(
    `UPDATE public.independent_study_topics
        SET ${column} = ${column} + 1,
            last_studied_at = now(),
            updated_at = now()
      WHERE profile_id = $1 AND course_id = $2 AND btrim(lower(topic)) = btrim(lower($3))`,
    [actor.id, courseId, topic],
  );
}

/**
 * Create or retrieve an independent study session for a topic.
 * Gemini topic-map generation always runs outside any database transaction.
 */
export async function getOrCreateIndependentSession(
  actor: Actor,
  input: IndependentSessionInput,
): Promise<IndependentSessionResult> {
  const course = await assertCourseAccess(actor, input.courseId);
  const topic = cleanText(input.topic);
  if (!topic) throw badRequest('Please enter a topic to study.');
  if (topic.length < 2) throw badRequest('Topic must be at least 2 characters.');

  const difficulty = normaliseDifficulty(input.difficulty);

  const existing = await withActor(actor.id, async (tx) => {
    const found = await tx.query<SessionRow>(
      `SELECT * FROM public.study_sessions
        WHERE profile_id = $1
          AND course_id = $2
          AND material_id IS NULL
          AND btrim(lower(topic)) = btrim(lower($3))`,
      [actor.id, course.id, topic],
    );
    const session = found.rows[0];
    if (!session) return null;

    await tx.query(
      `UPDATE public.study_sessions
          SET last_activity_at = now(),
              difficulty = $2
        WHERE id = $1`,
      [session.id, difficulty],
    );

    await tx.query(
      `INSERT INTO public.independent_study_topics
         (profile_id, course_id, topic, difficulty)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (profile_id, course_id, btrim(lower(topic))) DO UPDATE
         SET difficulty = EXCLUDED.difficulty,
             last_studied_at = now(),
             updated_at = now()`,
      [actor.id, course.id, topic, difficulty],
    );

    const topics = await tx.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM public.study_topics WHERE session_id = $1`,
      [session.id],
    );
    return { session, hasTopics: Number(topics.rows[0]?.count ?? 0) > 0 };
  });

  if (existing && existing.hasTopics) {
    return { sessionId: existing.session.id };
  }

  // Generate topic breakdown outside any transaction.
  const generatedTopics = await generateTopicsForIndependent(
    actor,
    {
      id: course.id,
      courseName: course.courseName,
      courseCode: course.courseCode,
      academicYear: course.academicYear,
      semester: course.semester,
    },
    topic,
    difficulty,
  );

  return withActor(actor.id, async (tx) => {
    let session = existing?.session ?? null;

    if (!session) {
      const inserted = await tx.query<SessionRow>(
        `INSERT INTO public.study_sessions
           (profile_id, course_id, material_id, topic, difficulty, status)
         VALUES ($1, $2, NULL, $3, $4, 'active')
         ON CONFLICT (profile_id, course_id, btrim(lower(topic)))
         WHERE material_id IS NULL AND topic IS NOT NULL
         DO UPDATE SET last_activity_at = now(), difficulty = EXCLUDED.difficulty
         RETURNING *`,
        [actor.id, course.id, topic, difficulty],
      );
      session = inserted.rows[0];
    }

    await tx.query(
      `INSERT INTO public.study_progress
         (profile_id, material_id, session_id, last_studied_at)
       VALUES ($1, NULL, $2, now())
       ON CONFLICT (profile_id, session_id) DO UPDATE
         SET last_studied_at = now()`,
      [actor.id, session.id],
    );

    await tx.query(
      `INSERT INTO public.independent_study_topics
         (profile_id, course_id, topic, difficulty)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (profile_id, course_id, btrim(lower(topic))) DO UPDATE
         SET difficulty = EXCLUDED.difficulty,
             last_studied_at = now(),
             updated_at = now()`,
      [actor.id, course.id, topic, difficulty],
    );

    const currentTopics = await tx.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM public.study_topics WHERE session_id = $1`,
      [session.id],
    );

    if (Number(currentTopics.rows[0]?.count ?? 0) === 0) {
      for (const [position, item] of generatedTopics.entries()) {
        const topicResult = await tx.query<{ id: string }>(
          `INSERT INTO public.study_topics
             (session_id, profile_id, position, title, description, difficulty,
              learning_objectives, subtopics, source_refs)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb)
           RETURNING id`,
          [
            session.id,
            actor.id,
            position,
            item.title,
            item.description,
            item.difficulty,
            JSON.stringify(item.learningObjectives),
            JSON.stringify(item.subtopics),
            JSON.stringify(item.sourceRefs),
          ],
        );

        await tx.query(
          `INSERT INTO public.study_topic_progress (profile_id, topic_id, completed, last_viewed_at)
           VALUES ($1, $2, false, now())
           ON CONFLICT (profile_id, topic_id) DO NOTHING`,
          [actor.id, topicResult.rows[0].id],
        );
      }

      await tx.query(
        `UPDATE public.study_sessions SET topics_generated_at = now(), last_activity_at = now() WHERE id = $1`,
        [session.id],
      );
    }

    return { sessionId: session.id };
  });
}

/**
 * Get recent study sessions (both material-based and independent) for the actor.
 */
export async function getRecentStudySessions(
  actor: Actor,
  limit = 20,
): Promise<RecentStudySessionItem[]> {
  return withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      id: string;
      material_id: string | null;
      course_id: string;
      topic: string | null;
      difficulty: string | null;
      course_name: string;
      course_code: string | null;
      material_title: string | null;
      last_activity_at: Date | string;
    }>(
      `SELECT s.id, s.material_id, s.course_id, s.topic, s.difficulty,
              s.last_activity_at, c.course_name, c.course_code, m.title AS material_title
         FROM public.study_sessions s
         JOIN public.courses c ON c.id = s.course_id
         LEFT JOIN public.materials m ON m.id = s.material_id
        WHERE s.profile_id = $1
        ORDER BY s.last_activity_at DESC
        LIMIT $2`,
      [actor.id, limit],
    );

    return result.rows.map((row) => ({
      id: row.id,
      courseId: row.course_id,
      courseName: row.course_name,
      courseCode: row.course_code,
      materialId: row.material_id,
      materialTitle: row.material_title,
      topic: row.topic ?? row.material_title ?? 'Study session',
      difficulty: (row.difficulty as StudyDifficulty | null) ?? null,
      updatedAt: isoRequired(row.last_activity_at),
      type: row.material_id ? 'material' : 'independent',
    }));
  });
}

/**
 * Get independent study topics for the "Continue Learning" section.
 */
export async function getIndependentStudyTopics(actor: Actor): Promise<IndependentTopicSummary[]> {
  return withActor(actor.id, async (tx) => {
    const result = await tx.query<{
      id: string;
      session_id: string | null;
      course_id: string;
      topic: string;
      difficulty: string;
      explanations_count: number;
      flashcard_decks_count: number;
      quiz_attempts_count: number;
      last_studied_at: Date | string;
      created_at: Date | string;
      course_name: string;
      course_code: string | null;
    }>(
      `SELECT i.*, s.id AS session_id, c.course_name, c.course_code
         FROM public.independent_study_topics i
         JOIN public.courses c ON c.id = i.course_id
         LEFT JOIN public.study_sessions s
           ON s.profile_id = i.profile_id
          AND s.course_id = i.course_id
          AND s.material_id IS NULL
          AND btrim(lower(s.topic)) = btrim(lower(i.topic))
        WHERE i.profile_id = $1
        ORDER BY i.last_studied_at DESC`,
      [actor.id],
    );

    return result.rows.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      courseId: row.course_id,
      courseName: row.course_name,
      courseCode: row.course_code,
      topic: row.topic,
      difficulty: row.difficulty as StudyDifficulty,
      explanationsCount: Number(row.explanations_count),
      flashcardDecksCount: Number(row.flashcard_decks_count),
      quizAttemptsCount: Number(row.quiz_attempts_count),
      lastStudiedAt: isoRequired(row.last_studied_at),
      createdAt: isoRequired(row.created_at),
    }));
  });
}

/**
 * Get the full study workspace for an independent session.
 */
export async function getIndependentWorkspace(
  actor: Actor,
  sessionId: string,
): Promise<IndependentWorkspaceResponse> {
  return withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    const topics = await listTopicsTx(tx, actor, session.id);
    const decks = await listDecksTx(tx, actor, session.id);
    const progress = await buildIndependentProgressTx(tx, actor, session.id);

    return {
      session: mapSession(session),
      courseName: session.course_name,
      courseCode: session.course_code,
      topics,
      decks,
      progress,
    };
  });
}

async function buildIndependentProgressTx(
  tx: Db,
  actor: Actor,
  sessionId: string,
): Promise<StudyProgress> {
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
  const progressRow = await tx.query<{ last_studied_at: Date | string }>(
    `SELECT last_studied_at FROM public.study_progress
      WHERE profile_id = $1 AND session_id = $2`,
    [actor.id, sessionId],
  );

  const submitted = quizzes.rows.filter((row) => row.status === 'submitted');
  const quizAverage =
    submitted.length === 0
      ? 0
      : submitted.reduce(
          (sum, row) => sum + (Number(row.max_score) > 0 ? (Number(row.score) / Number(row.max_score)) * 100 : 0),
          0,
        ) / submitted.length;

  const studied = topics.rows.filter((row) => row.completed).length;

  return {
    topicsTotal: topics.rows.length,
    topicsStudied: studied,
    cardsTotal: Number(cards.rows[0]?.total ?? 0),
    cardsDue: Number(cards.rows[0]?.due ?? 0),
    cardsReviewed: Number(cards.rows[0]?.reviewed ?? 0),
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

/* -------------------------------------------------------------------------- */
/* Independent Topics & Explanations                                           */
/* -------------------------------------------------------------------------- */

export async function saveIndependentExplanation(
  actor: Actor,
  sessionId: string,
  topicId: string,
  kind: StudyExplanationKind,
  options: { refresh?: boolean } = {},
): Promise<{ explanation: StudyExplanation; cached: boolean }> {
  if (!options.refresh) {
    const stored = await withActor(actor.id, async (tx) => {
      const { topic } = await requireIndependentTopic(tx, actor, sessionId, topicId);
      const result = await tx.query<ExplanationRow>(
        `SELECT * FROM public.study_explanations
          WHERE topic_id = $1 AND profile_id = $2 AND kind = $3`,
        [topic.id, actor.id, kind],
      );
      if (result.rows.length > 0) {
        return mapExplanation(result.rows[0]);
      }
      return null;
    });
    if (stored) return { explanation: stored, cached: true };
  }

  const context = await withActor(actor.id, async (tx) => {
    const { session, topic } = await requireIndependentTopic(tx, actor, sessionId, topicId);
    return {
      course: {
        courseName: session.course_name,
        courseCode: session.course_code,
        academicYear: session.academic_year,
        semester: session.semester,
      },
      studyTopic: session.topic ?? topic.title,
      subtopic: {
        title: topic.title,
        description: topic.description,
        learningObjectives: json<string[]>(topic.learning_objectives, []),
      },
    };
  });

  const generated = await generateIndependentExplanation(
    actor,
    context.course,
    context.studyTopic,
    context.subtopic,
    kind,
  );

  const explanation = await withActor(actor.id, async (tx) => {
    const { session, topic } = await requireIndependentTopic(tx, actor, sessionId, topicId);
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

    await tx.query(
      `INSERT INTO public.study_topic_progress (profile_id, topic_id, completed, last_viewed_at)
       VALUES ($1, $2, false, now())
       ON CONFLICT (profile_id, topic_id) DO UPDATE SET last_viewed_at = now()`,
      [actor.id, topic.id],
    );
    await tx.query(`UPDATE public.study_sessions SET last_activity_at = now() WHERE id = $1`, [
      session.id,
    ]);
    await bumpIndependentTopicCounterTx(tx, actor, session.course_id, session.topic, 'explanations');

    return mapExplanation(result.rows[0]);
  });

  return { explanation, cached: false };
}

export async function setIndependentTopicProgress(
  actor: Actor,
  sessionId: string,
  topicId: string,
  completed: boolean,
): Promise<StudyProgressTopic> {
  return withActor(actor.id, async (tx) => {
    const { session, topic } = await requireIndependentTopic(tx, actor, sessionId, topicId);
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
/* Independent Flashcards                                                      */
/* -------------------------------------------------------------------------- */

export async function previewIndependentFlashcards(
  actor: Actor,
  sessionId: string,
  options: { difficulty: StudyDifficulty; topicId?: string | null; count: number },
) {
  const context = await withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    let subtopic: { title: string; description: string } | null = null;
    if (options.topicId) {
      const { topic } = await requireIndependentTopic(tx, actor, sessionId, options.topicId);
      subtopic = { title: topic.title, description: topic.description };
    }
    return {
      course: {
        courseName: session.course_name,
        courseCode: session.course_code,
        academicYear: session.academic_year,
        semester: session.semester,
      },
      studyTopic: session.topic ?? 'Study Topic',
      subtopic,
    };
  });

  return generateIndependentFlashcards(actor, context.course, context.studyTopic, {
    subtopic: context.subtopic,
    count: options.count,
    difficulty: options.difficulty,
  });
}

export async function createIndependentDeck(
  actor: Actor,
  sessionId: string,
  input: {
    name: string;
    difficulty: StudyDifficulty;
    topicId?: string | null;
    count: number;
    cards?: Array<{ front: string; back: string; example?: string | null; sourceRef?: string | null }>;
  },
): Promise<FlashcardDeck> {
  const name = input.name.trim();
  if (!name) throw badRequest('Give the deck a name.');

  let cards = input.cards ?? null;
  if (!cards) {
    cards = await previewIndependentFlashcards(actor, sessionId, {
      difficulty: input.difficulty,
      topicId: input.topicId ?? null,
      count: input.count,
    });
  }

  const normalised = z.array(cardSchema).min(1).max(50).parse(cards);

  return withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    const topicTitle = input.topicId
      ? (await requireIndependentTopic(tx, actor, sessionId, input.topicId)).topic.title
      : null;

    const deckResult = await tx.query<DeckRow>(
      `INSERT INTO public.flashcard_decks
         (session_id, profile_id, material_id, topic_id, name, difficulty, card_count)
       VALUES ($1, $2, NULL, $3, $4, $5, $6)
       RETURNING *`,
      [session.id, actor.id, input.topicId ?? null, name, input.difficulty, normalised.length],
    );
    const deck = deckResult.rows[0];
    const insertedCards: Flashcard[] = [];

    for (const [position, item] of normalised.entries()) {
      const cardResult = await tx.query<CardRow>(
        `INSERT INTO public.flashcards
           (deck_id, profile_id, position, front, back, example, source_ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          deck.id,
          actor.id,
          position,
          item.front,
          item.back,
          item.example ?? null,
          item.sourceRef ?? null,
        ],
      );
      insertedCards.push(mapCard(cardResult.rows[0]));
    }

    await tx.query(`UPDATE public.study_sessions SET last_activity_at = now() WHERE id = $1`, [
      session.id,
    ]);
    await bumpIndependentTopicCounterTx(
      tx,
      actor,
      session.course_id,
      session.topic,
      'flashcard_decks',
    );

    return {
      ...mapDeck({
        ...deck,
        due_count: insertedCards.length,
        reviewed_count: 0,
        topic_title: topicTitle,
      }),
      cards: insertedCards,
      history: [],
    };
  });
}

export async function listIndependentDecks(
  actor: Actor,
  sessionId: string,
): Promise<FlashcardDeckSummary[]> {
  return withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    return listDecksTx(tx, actor, session.id);
  });
}

export async function getIndependentDeck(
  actor: Actor,
  sessionId: string,
  deckId: string,
): Promise<FlashcardDeck> {
  assertUuid(deckId, 'flashcard deck');
  return withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    const decks = await tx.query<DeckRow>(
      `SELECT d.*, t.title AS topic_title
         FROM public.flashcard_decks d
         LEFT JOIN public.study_topics t ON t.id = d.topic_id
        WHERE d.id = $1 AND d.session_id = $2 AND d.profile_id = $3`,
      [deckId, session.id, actor.id],
    );
    const deck = decks.rows[0];
    if (!deck) throw notFound('That flashcard deck could not be found.');

    const cards = await tx.query<CardRow>(
      `SELECT * FROM public.flashcards WHERE deck_id = $1 ORDER BY position ASC`,
      [deck.id],
    );
    const reviews = await tx.query<{
      id: string;
      card_id: string;
      deck_id: string;
      result: string;
      previous_interval_days: number;
      new_interval_days: number;
      reviewed_at: Date | string;
    }>(
      `SELECT r.id, r.card_id, r.deck_id, r.result,
              r.previous_interval_days, r.new_interval_days, r.reviewed_at
         FROM public.flashcard_reviews r
        WHERE r.deck_id = $1 AND r.profile_id = $2
        ORDER BY r.reviewed_at DESC
        LIMIT 50`,
      [deck.id, actor.id],
    );

    const mappedCards = cards.rows.map(mapCard);
    const now = Date.now();
    const dueCount = mappedCards.filter((card) => new Date(card.dueAt).getTime() <= now).length;
    const reviewedCount = mappedCards.filter((card) => card.lastReviewedAt !== null).length;

    return {
      ...mapDeck({
        ...deck,
        card_count: mappedCards.length,
        due_count: dueCount,
        reviewed_count: reviewedCount,
      }),
      cards: mappedCards,
      history: reviews.rows.map(
        (row): FlashcardReview => ({
          id: row.id,
          cardId: row.card_id,
          deckId: row.deck_id,
          result: row.result as FlashcardReviewResult,
          previousIntervalDays: Number(row.previous_interval_days),
          newIntervalDays: Number(row.new_interval_days),
          reviewedAt: isoRequired(row.reviewed_at),
        }),
      ),
    };
  });
}

export async function deleteIndependentDeck(
  actor: Actor,
  sessionId: string,
  deckId: string,
): Promise<void> {
  assertUuid(deckId, 'flashcard deck');
  await withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    const result = await tx.query(
      `DELETE FROM public.flashcard_decks
        WHERE id = $1 AND session_id = $2 AND profile_id = $3
        RETURNING id`,
      [deckId, session.id, actor.id],
    );
    if (result.rows.length === 0) throw notFound('That flashcard deck could not be found.');
    await syncProgressTx(tx, actor, session);
  });
}

export async function reviewIndependentCard(
  actor: Actor,
  sessionId: string,
  deckId: string,
  cardId: string,
  result: FlashcardReviewResult,
): Promise<Flashcard> {
  assertUuid(deckId, 'flashcard deck');
  assertUuid(cardId, 'flashcard');
  return withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    const cards = await tx.query<CardRow>(
      `SELECT c.*
         FROM public.flashcards c
         JOIN public.flashcard_decks d ON d.id = c.deck_id
        WHERE c.id = $1 AND c.deck_id = $2 AND d.session_id = $3 AND c.profile_id = $4`,
      [cardId, deckId, session.id, actor.id],
    );
    const card = cards.rows[0];
    if (!card) throw notFound('That flashcard could not be found.');

    const next = scheduleReview(
      {
        ease: Number(card.ease),
        intervalDays: Number(card.interval_days),
        repetitions: Number(card.repetitions),
      },
      result,
    );

    const updated = await tx.query<CardRow>(
      `UPDATE public.flashcards
          SET ease = $3,
              interval_days = $4,
              repetitions = $5,
              due_at = $6,
              times_seen = times_seen + 1,
              times_correct = times_correct + $7,
              last_result = $8,
              last_reviewed_at = now()
        WHERE id = $1 AND profile_id = $2
        RETURNING *`,
      [
        card.id,
        actor.id,
        next.ease,
        next.intervalDays,
        next.repetitions,
        next.dueAt.toISOString(),
        result === 'knew' ? 1 : 0,
        result,
      ],
    );

    await tx.query(
      `INSERT INTO public.flashcard_reviews
         (card_id, deck_id, profile_id, result, previous_interval_days, new_interval_days)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [card.id, deckId, actor.id, result, Number(card.interval_days), next.intervalDays],
    );

    await syncProgressTx(tx, actor, session);
    return mapCard(updated.rows[0]);
  });
}

/* -------------------------------------------------------------------------- */
/* Independent Quizzes                                                         */
/* -------------------------------------------------------------------------- */

export async function listIndependentQuizAttempts(
  actor: Actor,
  sessionId: string,
  limit = 20,
): Promise<QuizAttemptSummary[]> {
  return withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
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

export async function createIndependentQuizAttempt(
  actor: Actor,
  sessionId: string,
  input: {
    difficulty: StudyDifficulty;
    count: number;
    types: QuizQuestionKind[];
    topicId?: string | null;
  },
): Promise<QuizAttemptSummary> {
  const context = await withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    let subtopic: { id: string; title: string; description: string } | null = null;
    if (input.topicId) {
      const { topic } = await requireIndependentTopic(tx, actor, sessionId, input.topicId);
      subtopic = { id: topic.id, title: topic.title, description: topic.description };
    }
    return {
      course: {
        courseName: session.course_name,
        courseCode: session.course_code,
        academicYear: session.academic_year,
        semester: session.semester,
      },
      studyTopic: session.topic ?? 'Study Topic',
      subtopic,
    };
  });

  const questions = await generateIndependentQuiz(actor, context.course, context.studyTopic, {
    subtopic: context.subtopic
      ? { title: context.subtopic.title, description: context.subtopic.description }
      : null,
    count: input.count,
    difficulty: input.difficulty,
    types: input.types,
  });

  const usedTypes = [...new Set(questions.map((question) => question.kind))];

  return withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    const attempt = await tx.query<AttemptRow>(
      `INSERT INTO public.quiz_attempts
         (session_id, profile_id, material_id, topic_id, difficulty, question_types,
          question_count, max_score)
       VALUES ($1, $2, NULL, $3, $4, $5::jsonb, $6, $7)
       RETURNING *`,
      [
        session.id,
        actor.id,
        context.subtopic?.id ?? null,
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

    await tx.query(`UPDATE public.study_sessions SET last_activity_at = now() WHERE id = $1`, [
      session.id,
    ]);
    await bumpIndependentTopicCounterTx(
      tx,
      actor,
      session.course_id,
      session.topic,
      'quiz_attempts',
    );

    return mapAttempt({
      ...attempt.rows[0],
      topic_title: context.subtopic?.title ?? null,
    });
  });
}

export async function getIndependentQuizAttempt(
  actor: Actor,
  sessionId: string,
  attemptId: string,
): Promise<QuizAttempt> {
  assertUuid(attemptId, 'quiz attempt');
  return withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    const attempts = await tx.query<AttemptRow>(
      `SELECT a.*, t.title AS topic_title
         FROM public.quiz_attempts a
         LEFT JOIN public.study_topics t ON t.id = a.topic_id
        WHERE a.id = $1 AND a.session_id = $2 AND a.profile_id = $3`,
      [attemptId, session.id, actor.id],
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
      questions: questions.rows.map((row) =>
        submitted ? answeredQuestion(row) : publicQuestion(row),
      ),
    };
  });
}

export async function submitIndependentQuizAttempt(
  actor: Actor,
  sessionId: string,
  attemptId: string,
  answers: Array<{ questionId: string; answer: QuizCorrectAnswer }>,
): Promise<QuizAttempt> {
  assertUuid(attemptId, 'quiz attempt');
  return withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    const attempts = await tx.query<AttemptRow>(
      `SELECT * FROM public.quiz_attempts
        WHERE id = $1 AND session_id = $2 AND profile_id = $3`,
      [attemptId, session.id, actor.id],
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

    await syncProgressTx(tx, actor, session);

    const submittedAttempts = await tx.query<AttemptRow>(
      `SELECT a.*, t.title AS topic_title
         FROM public.quiz_attempts a
         LEFT JOIN public.study_topics t ON t.id = a.topic_id
        WHERE a.id = $1 AND a.profile_id = $2`,
      [attemptId, actor.id],
    );

    const answered = await tx.query<QuestionRow>(
      `SELECT * FROM public.quiz_attempt_questions
        WHERE attempt_id = $1 ORDER BY position ASC`,
      [attemptId],
    );

    return {
      ...mapAttempt(submittedAttempts.rows[0]),
      questions: answered.rows.map(answeredQuestion),
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Independent Chat                                                            */
/* -------------------------------------------------------------------------- */

export async function listIndependentChatMessages(
  actor: Actor,
  sessionId: string,
  limit = 50,
): Promise<StudyChatMessage[]> {
  return withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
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

export async function askIndependentStudyChat(
  actor: Actor,
  sessionId: string,
  question: string,
): Promise<{ messages: StudyChatMessage[]; answer: StudyChatMessage }> {
  const context = await withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
    const rows = await tx.query<{ role: string; content: string }>(
      `SELECT role, content FROM public.study_chat_messages
        WHERE session_id = $1 AND profile_id = $2
        ORDER BY created_at DESC
        LIMIT 8`,
      [session.id, actor.id],
    );
    return {
      course: {
        courseName: session.course_name,
        courseCode: session.course_code,
        academicYear: session.academic_year,
        semester: session.semester,
      },
      topic: session.topic ?? 'Independent Study',
      history: rows.rows
        .reverse()
        .map((row) => ({ role: row.role as 'user' | 'assistant', content: row.content })),
    };
  });

  const generated = await answerIndependentStudyQuestion(
    actor,
    context.course,
    context.topic,
    context.history,
    question,
  );

  return withActor(actor.id, async (tx) => {
    const session = await requireIndependentSession(tx, actor, sessionId);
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

    await tx.query(`UPDATE public.study_sessions SET last_activity_at = now() WHERE id = $1`, [
      session.id,
    ]);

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
