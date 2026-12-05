/**
 * AI Learning System integration tests.
 *
 * These exercise the real Next.js route handlers, session cookies, PGlite with
 * row-level security, local storage and the shared Gemini client boundary. The
 * `@google/genai` SDK is mocked, so no network request is made and every call
 * is inspectable.
 */
import { rm } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  registerTestStudent,
  samplePdf,
  signIn,
  signOut,
} from './helpers';
import { withActor, withOwner } from '@/server/db/client';
import { getStorage } from '@/server/storage';
import { clearStudySourceCache } from '@/server/services/study-ai';
import { scheduleReview } from '@/server/services/study-workspace';
import type { Actor } from '@/lib/types';
import { pptxBuffer } from './office';

const { createInteractionMock, googleGenAIConstructorMock } = vi.hoisted(() => ({
  createInteractionMock: vi.fn(),
  googleGenAIConstructorMock: vi.fn(),
}));

vi.mock('@google/genai', () => {
  return {
    GoogleGenAI: class MockGoogleGenAI {
      interactions = {
        create: createInteractionMock,
      };
      constructor(options?: unknown) {
        googleGenAIConstructorMock(options);
      }
    },
  };
});

import { GET as getWorkspace } from '@/app/api/materials/[id]/study/workspace/route';
import { POST as postTopics } from '@/app/api/materials/[id]/study/topics/route';
import { PATCH as patchTopic } from '@/app/api/materials/[id]/study/topics/[topicId]/route';
import { POST as postExplanation } from '@/app/api/materials/[id]/study/topics/[topicId]/explanations/route';
import {
  GET as getDecks,
  POST as postDeck,
} from '@/app/api/materials/[id]/study/decks/route';
import { POST as postPreview } from '@/app/api/materials/[id]/study/decks/preview/route';
import {
  DELETE as deleteDeckRoute,
  GET as getDeck,
  PATCH as patchDeck,
} from '@/app/api/materials/[id]/study/decks/[deckId]/route';
import {
  DELETE as deleteCardRoute,
  PATCH as patchCard,
} from '@/app/api/materials/[id]/study/decks/[deckId]/cards/[cardId]/route';
import { POST as postReview } from '@/app/api/materials/[id]/study/decks/[deckId]/cards/[cardId]/review/route';
import {
  GET as getQuizzes,
  POST as postQuiz,
} from '@/app/api/materials/[id]/study/quizzes/route';
import {
  GET as getAttempt,
  POST as postSubmit,
} from '@/app/api/materials/[id]/study/quizzes/[attemptId]/route';
import { GET as getChat, POST as postChat } from '@/app/api/materials/[id]/study/chat/route';
import { GET as getProgress } from '@/app/api/materials/[id]/study/progress/route';

const PASSWORD = 'password123';

function params<T extends Record<string, string>>(values: T): { params: Promise<T> } {
  return { params: Promise.resolve(values) };
}

function jsonRequest(url: string, method = 'POST', body?: unknown): Request {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

let storageSequence = 0;

async function createStoredMaterial(options: {
  courseId: string;
  uploadedBy: string;
  title: string;
  filename?: string;
  fileType?: string;
  bytes?: Buffer;
  status?: 'approved' | 'pending' | 'rejected';
}): Promise<string> {
  const filename = options.filename ?? 'lecture-1.pdf';
  const bytes = options.bytes ?? samplePdf(options.title);
  storageSequence += 1;
  const storagePath = `materials/${options.courseId}/${Date.now()}-${storageSequence}-${filename}`;
  const mime = options.fileType ?? 'application/pdf';

  await getStorage().put(storagePath, bytes, mime);

  return withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.materials
         (title, course_id, academic_year, semester, storage_path,
          original_filename, file_type, file_size, uploaded_by, status)
       VALUES ($1, $2, '2025/2026', 1, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        options.title,
        options.courseId,
        storagePath,
        filename,
        mime,
        bytes.length,
        options.uploadedBy,
        options.status ?? 'approved',
      ],
    );
    return result.rows[0].id;
  });
}

interface Fixture {
  admin: Actor;
  rep: Actor;
  studentA: Actor;
  studentB: Actor;
  courseId: string;
  approvedPdfId: string;
  pendingPdfId: string;
  pptxId: string;
}

async function seedFixture(): Promise<Fixture> {
  const adminAccount = await createAccount({
    indexNumber: 'ADMIN/001',
    password: PASSWORD,
    displayName: 'Registrar',
    role: 'admin',
  });
  const repAccount = await createAccount({
    indexNumber: 'REP/001',
    password: PASSWORD,
    displayName: 'Course Rep',
    role: 'course_rep',
  });
  await registerTestStudent({
    indexNumber: 'STU/001',
    password: PASSWORD,
    displayName: 'Ada Student',
  });
  await registerTestStudent({
    indexNumber: 'STU/002',
    password: PASSWORD,
    displayName: 'Grace Student',
  });

  const admin = await signIn(adminAccount.indexNumber, PASSWORD);
  const rep = await signIn(repAccount.indexNumber, PASSWORD);
  const studentA = await signIn('STU/001', PASSWORD);
  const studentB = await signIn('STU/002', PASSWORD);

  const courseId = await createCourse({ courseCode: 'CS101', courseName: 'Algorithms' });

  const approvedPdfId = await createStoredMaterial({
    courseId,
    uploadedBy: rep.id,
    title: 'Week 1: Asymptotic Notation',
    status: 'approved',
  });
  const pendingPdfId = await createStoredMaterial({
    courseId,
    uploadedBy: rep.id,
    title: 'Week 2 Draft',
    status: 'pending',
  });
  const pptxId = await createStoredMaterial({
    courseId,
    uploadedBy: rep.id,
    title: 'Week 1 Slides',
    filename: 'week-1.pptx',
    fileType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    bytes: pptxBuffer(),
    status: 'approved',
  });

  await signOut();
  return { admin, rep, studentA, studentB, courseId, approvedPdfId, pendingPdfId, pptxId };
}

function topicPayload(): string {
  return JSON.stringify({
    topics: [
      {
        title: 'Asymptotic notation',
        description: 'How running time grows as the input grows.',
        difficulty: 'easy',
        learningObjectives: ['Explain Big-O', 'Compare growth rates'],
        subtopics: [
          {
            title: 'Big-O',
            description: 'An upper bound on growth.',
            sourceRefs: ['Slide 1', 'Slide 99'],
          },
        ],
        sourceRefs: ['Slide 1', 'Slide 99'],
      },
      {
        title: 'Recursion',
        description: 'A function that calls itself.',
        difficulty: 'medium',
        learningObjectives: ['Identify a base case'],
        subtopics: [{ title: 'Base case', description: 'The stopping condition.', sourceRefs: ['Slide 2'] }],
        sourceRefs: ['Slide 2'],
      },
    ],
  });
}

function explanationPayload(): string {
  return JSON.stringify({
    content: 'Big-O describes how an algorithm slows down as its input grows.',
    terminology: [{ term: 'Big-O', definition: 'An asymptotic upper bound.' }],
    realWorldExamples: [
      { title: 'Searching a list', explanation: 'Linear search checks every item.', sourceRef: 'Slide 1' },
    ],
    examPoints: ['Big-O is an upper bound, not an exact runtime.'],
    summary: 'Big-O measures growth.',
    sourceRefs: ['Slide 1', 'Slide 99'],
  });
}

function flashcardPayload(count: number): string {
  return JSON.stringify({
    cards: Array.from({ length: count }, (_, index) => ({
      front: `Term ${index + 1}`,
      back: `Definition ${index + 1}`,
      example: index === 0 ? 'A worked example.' : undefined,
      sourceRef: index === 0 ? 'Slide 1' : 'Slide 99',
    })),
  });
}

function quizPayload(): string {
  return JSON.stringify({
    questions: [
      {
        kind: 'mcq',
        question: 'Which notation describes an upper bound?',
        options: ['Big-O', 'Big-Theta', 'Big-Omega', 'None'],
        correctOptionIndex: 0,
        explanation: 'Big-O is an asymptotic upper bound.',
        sourceRef: 'Slide 1',
      },
      {
        kind: 'true_false',
        question: 'Big-O is an upper bound on growth.',
        options: ['True', 'False'],
        correctOptionIndex: 0,
        explanation: 'That is the definition used in the lecture.',
        sourceRef: 'Slide 1',
      },
      {
        kind: 'short_answer',
        question: 'What does Big-O describe?',
        options: [],
        acceptedAnswers: ['asymptotic upper bound', 'upper bound'],
        explanation: 'It bounds growth from above.',
        sourceRef: 'Slide 2',
      },
    ],
  });
}

describe('AI Learning System', () => {
  let fx: Fixture;

  beforeAll(async () => {
    await createTestDatabase();
  });

  afterAll(async () => {
    await rm('.data/test-storage', { recursive: true, force: true });
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_TIMEOUT_MS;
  });

  beforeEach(async () => {
    await clearDatabase();
    await rm('.data/test-storage', { recursive: true, force: true });
    clearStudySourceCache();
    createInteractionMock.mockReset();
    googleGenAIConstructorMock.mockReset();
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_TIMEOUT_MS;
    fx = await seedFixture();
  });

  /* ------------------------------------------------------------------------ */
  /* Workspace, authorisation and RLS                                         */
  /* ------------------------------------------------------------------------ */

  describe('workspace and access control', () => {
    it('requires authentication', async () => {
      const response = await getWorkspace(
        jsonRequest(`/api/materials/${fx.approvedPdfId}/study/workspace`, 'GET'),
        params({ id: fx.approvedPdfId }),
      );
      expect(response.status).toBe(401);
    });

    it('creates an empty workspace for an approved material', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);

      const response = await getWorkspace(
        jsonRequest(`/api/materials/${fx.approvedPdfId}/study/workspace`, 'GET'),
        params({ id: fx.approvedPdfId }),
      );
      expect(response.status).toBe(200);

      const payload = await response.json();
      expect(payload.ok).toBe(true);
      expect(payload.workspace.session.materialId).toBe(fx.approvedPdfId);
      expect(payload.workspace.topics).toEqual([]);
      expect(payload.workspace.decks).toEqual([]);
      expect(payload.workspace.progress).toMatchObject({
        topicsTotal: 0,
        topicsStudied: 0,
        cardsTotal: 0,
        cardsDue: 0,
        quizzesTaken: 0,
      });
    });

    it('hides pending material from students', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);

      const response = await getWorkspace(
        jsonRequest(`/api/materials/${fx.pendingPdfId}/study/workspace`, 'GET'),
        params({ id: fx.pendingPdfId }),
      );
      expect(response.status).toBe(404);
    });

    it('keeps one learner’s decks invisible to another learner', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({ id: 'i', output_text: flashcardPayload(4) });
      const created = await postDeck(
        jsonRequest(`/api/materials/${fx.approvedPdfId}/study/decks`, 'POST', {
          name: 'Ada’s deck',
          difficulty: 'easy',
          count: 4,
        }),
        params({ id: fx.approvedPdfId }),
      );
      expect(created.status).toBe(201);
      const deckId = (await created.json()).deck.id as string;

      const own = await getDecks(
        jsonRequest(`/api/materials/${fx.approvedPdfId}/study/decks`, 'GET'),
        params({ id: fx.approvedPdfId }),
      );
      expect((await own.json()).decks).toHaveLength(1);

      await signIn(fx.studentB.indexNumber, PASSWORD);

      const otherList = await getDecks(
        jsonRequest(`/api/materials/${fx.approvedPdfId}/study/decks`, 'GET'),
        params({ id: fx.approvedPdfId }),
      );
      expect((await otherList.json()).decks).toEqual([]);

      const otherDeck = await getDeck(
        jsonRequest(`/api/materials/${fx.approvedPdfId}/study/decks/${deckId}`, 'GET'),
        params({ id: fx.approvedPdfId, deckId }),
      );
      expect(otherDeck.status).toBe(404);
    });

    it('enforces row-level security in the database itself', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({ id: 'i', output_text: flashcardPayload(4) });
      const created = await postDeck(
        jsonRequest(`/api/materials/${fx.approvedPdfId}/study/decks`, 'POST', {
          name: 'Private deck',
          difficulty: 'medium',
          count: 4,
        }),
        params({ id: fx.approvedPdfId }),
      );
      expect(created.status).toBe(201);

      const own = await withActor(fx.studentA.id, (tx) =>
        tx.query<{ count: number }>('SELECT count(*)::int AS count FROM public.flashcard_decks'),
      );
      expect(own.rows[0].count).toBe(1);

      const other = await withActor(fx.studentB.id, (tx) =>
        tx.query<{ count: number }>('SELECT count(*)::int AS count FROM public.flashcard_decks'),
      );
      expect(other.rows[0].count).toBe(0);

      // A learner cannot create a row that claims to belong to somebody else.
      await expect(
        withActor(fx.studentA.id, (tx) =>
          tx.query(
            `INSERT INTO public.study_sessions (profile_id, material_id, course_id)
             VALUES ($1, $2, $3)`,
            [fx.studentB.id, fx.approvedPdfId, fx.courseId],
          ),
        ),
      ).rejects.toThrow();
    });
  });

  /* ------------------------------------------------------------------------ */
  /* Topics and explanations                                                  */
  /* ------------------------------------------------------------------------ */

  describe('topics and simplified explanations', () => {
    it('generates and stores a topic map with only real slide references', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({ id: 'topics-1', output_text: topicPayload() });

      const response = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      expect(response.status).toBe(200);

      const payload = await response.json();
      expect(payload.generated).toBe(true);
      expect(payload.topics).toHaveLength(2);
      expect(payload.topics[0]).toMatchObject({
        title: 'Asymptotic notation',
        difficulty: 'easy',
        position: 0,
      });
      expect(payload.topics[0].sourceRefs).toEqual(['Slide 1']);
      expect(payload.topics[0].subtopics[0].sourceRefs).toEqual(['Slide 1']);
      expect(payload.topics[1].sourceRefs).toEqual(['Slide 2']);
      expect(createInteractionMock).toHaveBeenCalledTimes(1);
    });

    it('reuses the stored map without spending another AI request', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({ id: 'topics-1', output_text: topicPayload() });

      const first = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      expect((await first.json()).generated).toBe(true);

      const second = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      const secondPayload = await second.json();
      expect(secondPayload.generated).toBe(false);
      expect(secondPayload.topics).toHaveLength(2);
      expect(createInteractionMock).toHaveBeenCalledTimes(1);
    });

    it('refreshes the map when explicitly asked', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock
        .mockResolvedValueOnce({ id: 'topics-1', output_text: topicPayload() })
        .mockResolvedValueOnce({ id: 'topics-2', output_text: topicPayload() });

      await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      const refreshed = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: true }),
        params({ id: fx.pptxId }),
      );

      expect((await refreshed.json()).generated).toBe(true);
      expect(createInteractionMock).toHaveBeenCalledTimes(2);
    });

    it('stores an explanation, then serves it from the database', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock
        .mockResolvedValueOnce({ id: 'topics-1', output_text: topicPayload() })
        .mockResolvedValueOnce({ id: 'explanation-1', output_text: explanationPayload() });

      const topics = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      const topicId = (await topics.json()).topics[0].id as string;

      const first = await postExplanation(
        jsonRequest(
          `/api/materials/${fx.pptxId}/study/topics/${topicId}/explanations`,
          'POST',
          { kind: 'overview' },
        ),
        params({ id: fx.pptxId, topicId }),
      );
      expect(first.status).toBe(200);
      const firstPayload = await first.json();
      expect(firstPayload.cached).toBe(false);
      expect(firstPayload.explanation).toMatchObject({
        topicId,
        kind: 'overview',
        content: expect.stringContaining('Big-O'),
        summary: 'Big-O measures growth.',
      });
      expect(firstPayload.explanation.terminology[0].term).toBe('Big-O');
      expect(firstPayload.explanation.realWorldExamples[0].sourceRef).toBe('Slide 1');
      expect(firstPayload.explanation.sourceRefs).toEqual(['Slide 1']);

      const second = await postExplanation(
        jsonRequest(
          `/api/materials/${fx.pptxId}/study/topics/${topicId}/explanations`,
          'POST',
          { kind: 'overview' },
        ),
        params({ id: fx.pptxId, topicId }),
      );
      const secondPayload = await second.json();
      expect(secondPayload.cached).toBe(true);
      expect(secondPayload.explanation.id).toBe(firstPayload.explanation.id);
      expect(createInteractionMock).toHaveBeenCalledTimes(2);
    });

    it('runs one of the follow-up study actions and marks the topic studied', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock
        .mockResolvedValueOnce({ id: 'topics-1', output_text: topicPayload() })
        .mockResolvedValueOnce({ id: 'explanation-2', output_text: explanationPayload() });

      const topics = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      const topicId = (await topics.json()).topics[0].id as string;

      const response = await postExplanation(
        jsonRequest(
          `/api/materials/${fx.pptxId}/study/topics/${topicId}/explanations`,
          'POST',
          { kind: 'simpler' },
        ),
        params({ id: fx.pptxId, topicId }),
      );
      expect(response.status).toBe(200);
      expect((await response.json()).explanation.kind).toBe('simpler');

      const progressResponse = await getProgress(
        jsonRequest(`/api/materials/${fx.pptxId}/study/progress`, 'GET'),
        params({ id: fx.pptxId }),
      );
      const progress = (await progressResponse.json()).progress;
      expect(progress.topics[0].hasExplanation).toBe(true);
      expect(progress.topics[0].lastViewedAt).toBeTruthy();
    });

    it('validates the explanation kind and unknown topics', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);

      const badKind = await postExplanation(
        jsonRequest(
          `/api/materials/${fx.pptxId}/study/topics/00000000-0000-0000-0000-000000000000/explanations`,
          'POST',
          { kind: 'poetry' },
        ),
        params({ id: fx.pptxId, topicId: '00000000-0000-0000-0000-000000000000' }),
      );
      expect(badKind.status).toBe(400);

      const unknown = await postExplanation(
        jsonRequest(
          `/api/materials/${fx.pptxId}/study/topics/00000000-0000-0000-0000-000000000000/explanations`,
          'POST',
          { kind: 'overview' },
        ),
        params({ id: fx.pptxId, topicId: '00000000-0000-0000-0000-000000000000' }),
      );
      expect(unknown.status).toBe(404);
      expect(createInteractionMock).not.toHaveBeenCalled();
    });

    it('marks and unmarks a topic as studied', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({ id: 'topics-1', output_text: topicPayload() });
      const topics = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      const topicId = (await topics.json()).topics[0].id as string;

      const completed = await patchTopic(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics/${topicId}`, 'PATCH', {
          completed: true,
        }),
        params({ id: fx.pptxId, topicId }),
      );
      expect(completed.status).toBe(200);
      expect((await completed.json()).topic).toMatchObject({ topicId, completed: true });

      const progress = await getProgress(
        jsonRequest(`/api/materials/${fx.pptxId}/study/progress`, 'GET'),
        params({ id: fx.pptxId }),
      );
      expect((await progress.json()).progress.topicsStudied).toBe(1);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* Flashcards and spaced repetition                                         */
  /* ------------------------------------------------------------------------ */

  describe('flashcards and revision', () => {
    it('previews cards without saving them, then saves the preview verbatim', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({ id: 'cards-1', output_text: flashcardPayload(4) });

      const preview = await postPreview(
        jsonRequest(`/api/materials/${fx.pptxId}/study/decks/preview`, 'POST', {
          difficulty: 'easy',
          count: 4,
        }),
        params({ id: fx.pptxId }),
      );
      expect(preview.status).toBe(200);
      const cards = (await preview.json()).cards;
      expect(cards).toHaveLength(4);
      expect(cards[0].sourceRef).toBe('Slide 1');
      expect(cards[1].sourceRef).toBeNull();

      const empty = await getDecks(
        jsonRequest(`/api/materials/${fx.pptxId}/study/decks`, 'GET'),
        params({ id: fx.pptxId }),
      );
      expect((await empty.json()).decks).toEqual([]);

      const saved = await postDeck(
        jsonRequest(`/api/materials/${fx.pptxId}/study/decks`, 'POST', {
          name: 'Week 1 preview',
          difficulty: 'easy',
          cards,
        }),
        params({ id: fx.pptxId }),
      );
      expect(saved.status).toBe(201);
      const savedDeck = (await saved.json()).deck;
      expect(savedDeck.name).toBe('Week 1 preview');
      expect(savedDeck.cardCount).toBe(4);
      expect(savedDeck.cards).toHaveLength(4);
      expect(savedDeck.cards[0].front).toBe('Term 1');
      expect(createInteractionMock).toHaveBeenCalledTimes(1);
    });

    it('generates a named deck when no preview is supplied', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({ id: 'cards-2', output_text: flashcardPayload(4) });

      const response = await postDeck(
        jsonRequest(`/api/materials/${fx.pptxId}/study/decks`, 'POST', {
          name: 'Generated deck',
          difficulty: 'hard',
          count: 4,
        }),
        params({ id: fx.pptxId }),
      );
      expect(response.status).toBe(201);
      const deck = (await response.json()).deck;
      expect(deck.name).toBe('Generated deck');
      expect(deck.difficulty).toBe('hard');
      expect(deck.cardCount).toBe(4);
      expect(deck.dueCount).toBe(4);
      expect(deck.reviewedCount).toBe(0);
    });

    it('renames a deck and edits and deletes its cards', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({ id: 'cards-3', output_text: flashcardPayload(4) });
      const created = await postDeck(
        jsonRequest(`/api/materials/${fx.pptxId}/study/decks`, 'POST', {
          name: 'Old name',
          difficulty: 'medium',
          count: 4,
        }),
        params({ id: fx.pptxId }),
      );
      const deck = (await created.json()).deck;
      const deckId = deck.id as string;
      const cardId = deck.cards[0].id as string;

      const renamed = await patchDeck(
        jsonRequest(`/api/materials/${fx.pptxId}/study/decks/${deckId}`, 'PATCH', {
          name: 'New name',
        }),
        params({ id: fx.pptxId, deckId }),
      );
      expect(renamed.status).toBe(200);
      expect((await renamed.json()).deck.name).toBe('New name');

      const edited = await patchCard(
        jsonRequest(
          `/api/materials/${fx.pptxId}/study/decks/${deckId}/cards/${cardId}`,
          'PATCH',
          { front: 'Updated front', back: 'Updated back', example: null },
        ),
        params({ id: fx.pptxId, deckId, cardId }),
      );
      expect(edited.status).toBe(200);
      expect((await edited.json()).card).toMatchObject({
        front: 'Updated front',
        back: 'Updated back',
        example: null,
      });

      const removed = await deleteCardRoute(
        jsonRequest(
          `/api/materials/${fx.pptxId}/study/decks/${deckId}/cards/${cardId}`,
          'DELETE',
        ),
        params({ id: fx.pptxId, deckId, cardId }),
      );
      expect(removed.status).toBe(200);

      const after = await getDeck(
        jsonRequest(`/api/materials/${fx.pptxId}/study/decks/${deckId}`, 'GET'),
        params({ id: fx.pptxId, deckId }),
      );
      const afterPayload = await after.json();
      expect(afterPayload.deck).toMatchObject({ cardCount: 3 });
      expect(afterPayload.deck.cards).toHaveLength(3);

      const deleted = await deleteDeckRoute(
        jsonRequest(`/api/materials/${fx.pptxId}/study/decks/${deckId}`, 'DELETE'),
        params({ id: fx.pptxId, deckId }),
      );
      expect(deleted.status).toBe(200);

      const gone = await getDeck(
        jsonRequest(`/api/materials/${fx.pptxId}/study/decks/${deckId}`, 'GET'),
        params({ id: fx.pptxId, deckId }),
      );
      expect(gone.status).toBe(404);
    });

    it('reschedules a card for each revision grade and stores the history', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({ id: 'cards-4', output_text: flashcardPayload(4) });
      const created = await postDeck(
        jsonRequest(`/api/materials/${fx.pptxId}/study/decks`, 'POST', {
          name: 'Revision deck',
          difficulty: 'medium',
          count: 4,
        }),
        params({ id: fx.pptxId }),
      );
      const deck = (await created.json()).deck;
      const deckId = deck.id as string;
      const cardId = deck.cards[0].id as string;

      const knew = await postReview(
        jsonRequest(
          `/api/materials/${fx.pptxId}/study/decks/${deckId}/cards/${cardId}/review`,
          'POST',
          { result: 'knew' },
        ),
        params({ id: fx.pptxId, deckId, cardId }),
      );
      expect(knew.status).toBe(200);
      const knewPayload = await knew.json();
      expect(knewPayload.card).toMatchObject({
        repetitions: 1,
        intervalDays: 1,
        timesSeen: 1,
        timesCorrect: 1,
        lastResult: 'knew',
      });
      expect(knewPayload.review).toMatchObject({ previousIntervalDays: 0, newIntervalDays: 1 });
      expect(knewPayload.progress.cardsReviewed).toBe(1);

      const almost = await postReview(
        jsonRequest(
          `/api/materials/${fx.pptxId}/study/decks/${deckId}/cards/${cardId}/review`,
          'POST',
          { result: 'almost' },
        ),
        params({ id: fx.pptxId, deckId, cardId }),
      );
      const almostCard = (await almost.json()).card;
      expect(almostCard.lastResult).toBe('almost');
      expect(almostCard.timesSeen).toBe(2);
      expect(almostCard.timesCorrect).toBe(1);
      expect(almostCard.ease).toBeCloseTo(2.55, 2);

      const didntKnow = await postReview(
        jsonRequest(
          `/api/materials/${fx.pptxId}/study/decks/${deckId}/cards/${cardId}/review`,
          'POST',
          { result: 'didnt_know' },
        ),
        params({ id: fx.pptxId, deckId, cardId }),
      );
      const forgotCard = (await didntKnow.json()).card;
      expect(forgotCard).toMatchObject({ intervalDays: 0, repetitions: 0 });
      expect(forgotCard.ease).toBeCloseTo(2.35, 2);

      const history = await getDeck(
        jsonRequest(`/api/materials/${fx.pptxId}/study/decks/${deckId}`, 'GET'),
        params({ id: fx.pptxId, deckId }),
      );
      expect((await history.json()).deck.history).toHaveLength(3);
    });

    it('calculates a bounded SM-2 style schedule', () => {
      const now = new Date('2026-05-01T12:00:00.000Z');

      const first = scheduleReview({ ease: 2.5, intervalDays: 0, repetitions: 0 }, 'knew', now);
      expect(first).toMatchObject({ ease: 2.6, intervalDays: 1, repetitions: 1 });
      expect(first.dueAt.toISOString()).toBe('2026-05-02T12:00:00.000Z');

      const second = scheduleReview(first, 'knew', now);
      expect(second).toMatchObject({ ease: 2.7, intervalDays: 3, repetitions: 2 });

      const third = scheduleReview(second, 'knew', now);
      expect(third).toMatchObject({ intervalDays: 8, repetitions: 3 });
      expect(third.ease).toBeCloseTo(2.8, 6);

      const almost = scheduleReview({ ease: 2.5, intervalDays: 10, repetitions: 3 }, 'almost', now);
      expect(almost).toMatchObject({ ease: 2.45, intervalDays: 12, repetitions: 3 });

      const forgot = scheduleReview({ ease: 1.35, intervalDays: 10, repetitions: 3 }, 'didnt_know', now);
      expect(forgot).toMatchObject({ ease: 1.3, intervalDays: 0, repetitions: 0 });
      expect(forgot.dueAt.getTime()).toBe(now.getTime() + 10 * 60 * 1000);

      const capped = scheduleReview({ ease: 3, intervalDays: 3, repetitions: 5 }, 'knew', now);
      expect(capped.ease).toBe(3);
      expect(capped.intervalDays).toBe(9);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* Quizzes                                                                  */
  /* ------------------------------------------------------------------------ */

  describe('practice quizzes', () => {
    async function createAttempt(): Promise<{ attemptId: string; questions: any[] }> {
      createInteractionMock.mockResolvedValueOnce({ id: 'quiz-1', output_text: quizPayload() });
      const created = await postQuiz(
        jsonRequest(`/api/materials/${fx.pptxId}/study/quizzes`, 'POST', {
          difficulty: 'medium',
          count: 3,
          types: ['mcq', 'true_false', 'short_answer'],
        }),
        params({ id: fx.pptxId }),
      );
      expect(created.status).toBe(201);
      const attempt = (await created.json()).attempt;
      expect(attempt).toMatchObject({
        materialId: fx.pptxId,
        questionCount: 3,
        maxScore: 3,
        status: 'in_progress',
      });

      const loaded = await getAttempt(
        jsonRequest(`/api/materials/${fx.pptxId}/study/quizzes/${attempt.id}`, 'GET'),
        params({ id: fx.pptxId, attemptId: attempt.id }),
      );
      expect(loaded.status).toBe(200);
      return { attemptId: attempt.id, questions: (await loaded.json()).attempt.questions };
    }

    it('withholds answers until submission and then scores every question type', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      const { attemptId, questions } = await createAttempt();

      expect(questions).toHaveLength(3);
      expect(questions[0].correctAnswer).toEqual({});
      expect(questions[0].explanation).toBe('');
      expect(questions[2].kind).toBe('short_answer');

      const submitted = await postSubmit(
        jsonRequest(`/api/materials/${fx.pptxId}/study/quizzes/${attemptId}`, 'POST', {
          answers: [
            { questionId: questions[0].id, answer: { index: 0 } },
            { questionId: questions[1].id, answer: { index: 1 } },
            { questionId: questions[2].id, answer: { text: 'Asymptotic upper bound!' } },
          ],
        }),
        params({ id: fx.pptxId, attemptId }),
      );
      expect(submitted.status).toBe(200);

      const attempt = (await submitted.json()).attempt;
      expect(attempt).toMatchObject({ score: 2, maxScore: 3, status: 'submitted' });
      expect(attempt.completedAt).toBeTruthy();
      expect(attempt.questions[0].isCorrect).toBe(true);
      expect(attempt.questions[1].isCorrect).toBe(false);
      expect(attempt.questions[2].isCorrect).toBe(true);
      expect(attempt.questions[0].correctAnswer).toEqual({ index: 0 });
      expect(attempt.questions[2].correctAnswer).toEqual({
        accepted: ['asymptotic upper bound', 'upper bound'],
      });
      expect(attempt.questions[0].explanation).toContain('upper bound');

      const again = await postSubmit(
        jsonRequest(`/api/materials/${fx.pptxId}/study/quizzes/${attemptId}`, 'POST', {
          answers: [{ questionId: questions[0].id, answer: { index: 0 } }],
        }),
        params({ id: fx.pptxId, attemptId }),
      );
      expect(again.status).toBe(400);
    });

    it('rejects answers that do not belong to the quiz', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      const { attemptId } = await createAttempt();

      const response = await postSubmit(
        jsonRequest(`/api/materials/${fx.pptxId}/study/quizzes/${attemptId}`, 'POST', {
          answers: [
            {
              questionId: '00000000-0000-0000-0000-000000000000',
              answer: { index: 0 },
            },
          ],
        }),
        params({ id: fx.pptxId, attemptId }),
      );
      expect(response.status).toBe(400);
    });

    it('lists quiz history and feeds it into progress', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      const { attemptId, questions } = await createAttempt();
      await postSubmit(
        jsonRequest(`/api/materials/${fx.pptxId}/study/quizzes/${attemptId}`, 'POST', {
          answers: [
            { questionId: questions[0].id, answer: { index: 0 } },
            { questionId: questions[1].id, answer: { index: 0 } },
            { questionId: questions[2].id, answer: { text: 'Nope' } },
          ],
        }),
        params({ id: fx.pptxId, attemptId }),
      );

      const list = await getQuizzes(
        jsonRequest(`/api/materials/${fx.pptxId}/study/quizzes`, 'GET'),
        params({ id: fx.pptxId }),
      );
      const attempts = (await list.json()).attempts;
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({ id: attemptId, score: 2, maxScore: 3 });

      const progress = await getProgress(
        jsonRequest(`/api/materials/${fx.pptxId}/study/progress`, 'GET'),
        params({ id: fx.pptxId }),
      );
      expect((await progress.json()).progress).toMatchObject({
        quizzesTaken: 1,
        quizAverage: 66.7,
      });
    });

    it('does not let another learner open the attempt', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      const { attemptId } = await createAttempt();

      await signIn(fx.studentB.indexNumber, PASSWORD);
      const response = await getAttempt(
        jsonRequest(`/api/materials/${fx.pptxId}/study/quizzes/${attemptId}`, 'GET'),
        params({ id: fx.pptxId, attemptId }),
      );
      expect(response.status).toBe(404);
    });

    it('validates the quiz request', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);

      const badCount = await postQuiz(
        jsonRequest(`/api/materials/${fx.pptxId}/study/quizzes`, 'POST', {
          difficulty: 'medium',
          count: 1,
          types: ['mcq'],
        }),
        params({ id: fx.pptxId }),
      );
      expect(badCount.status).toBe(400);

      const badType = await postQuiz(
        jsonRequest(`/api/materials/${fx.pptxId}/study/quizzes`, 'POST', {
          difficulty: 'medium',
          count: 3,
          types: ['essay'],
        }),
        params({ id: fx.pptxId }),
      );
      expect(badType.status).toBe(400);
      expect(createInteractionMock).not.toHaveBeenCalled();
    });
  });

  /* ------------------------------------------------------------------------ */
  /* Chat                                                                     */
  /* ------------------------------------------------------------------------ */

  describe('lecture-grounded chat', () => {
    it('answers from the lecture and keeps the extra context separate', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({
        id: 'chat-1',
        output_text: JSON.stringify({
          lectureAnswer: 'Big-O is an asymptotic upper bound.',
          extraContext: 'Outside the lecture material: it is often compared with Big-Theta.',
          sourceRefs: ['Slide 1', 'Slide 99'],
        }),
      });

      const response = await postChat(
        jsonRequest(`/api/materials/${fx.pptxId}/study/chat`, 'POST', {
          question: 'What is Big-O?',
        }),
        params({ id: fx.pptxId }),
      );
      expect(response.status).toBe(200);

      const payload = await response.json();
      expect(payload.messages).toHaveLength(2);
      expect(payload.messages[0]).toMatchObject({ role: 'user', content: 'What is Big-O?' });
      expect(payload.answer).toMatchObject({
        role: 'assistant',
        content: 'Big-O is an asymptotic upper bound.',
        lectureContent: 'Big-O is an asymptotic upper bound.',
        extraContext: 'Outside the lecture material: it is often compared with Big-Theta.',
        sourceRefs: ['Slide 1'],
      });

      const call = createInteractionMock.mock.calls[0][0];
      expect(call.system_instruction).toContain('Slide 1');
      expect(call.input[0].text).toContain('What is Big-O?');
      expect(call.response_format).toMatchObject({
        type: 'text',
        mime_type: 'application/json',
      });
    });

    it('sends recent turns back to the model and returns the stored history', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock
        .mockResolvedValueOnce({
          id: 'chat-1',
          output_text: JSON.stringify({
            lectureAnswer: 'Big-O is an upper bound.',
            extraContext: '',
            sourceRefs: ['Slide 1'],
          }),
        })
        .mockResolvedValueOnce({
          id: 'chat-2',
          output_text: JSON.stringify({
            lectureAnswer: 'This is not covered in the lecture material.',
            extraContext: '',
            sourceRefs: [],
          }),
        });

      await postChat(
        jsonRequest(`/api/materials/${fx.pptxId}/study/chat`, 'POST', {
          question: 'What is Big-O?',
        }),
        params({ id: fx.pptxId }),
      );
      const second = await postChat(
        jsonRequest(`/api/materials/${fx.pptxId}/study/chat`, 'POST', {
          question: 'What is the lecturer’s favourite colour?',
        }),
        params({ id: fx.pptxId }),
      );
      const payload = await second.json();
      expect(payload.answer.extraContext).toBeNull();
      expect(payload.answer.lectureContent).toContain('not covered');

      const secondCall = createInteractionMock.mock.calls[1][0];
      expect(secondCall.input[0].text).toContain('Recent conversation');
      expect(secondCall.input[0].text).toContain('Student: What is Big-O?');
      expect(secondCall.input[0].text).toContain('Assistant: Big-O is an upper bound.');

      const history = await getChat(
        jsonRequest(`/api/materials/${fx.pptxId}/study/chat`, 'GET'),
        params({ id: fx.pptxId }),
      );
      const messages = (await history.json()).messages;
      expect(messages.map((message: { role: string }) => message.role)).toEqual([
        'user',
        'assistant',
        'user',
        'assistant',
      ]);
    });

    it('validates the question', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);

      const response = await postChat(
        jsonRequest(`/api/materials/${fx.pptxId}/study/chat`, 'POST', { question: '   ' }),
        params({ id: fx.pptxId }),
      );
      expect(response.status).toBe(400);
      expect(createInteractionMock).not.toHaveBeenCalled();
    });
  });

  /* ------------------------------------------------------------------------ */
  /* Configuration, failures and usage accounting                             */
  /* ------------------------------------------------------------------------ */

  describe('AI configuration and failures', () => {
    it('returns 503 when the Gemini key is missing', async () => {
      delete process.env.GEMINI_API_KEY;
      await signIn(fx.studentA.indexNumber, PASSWORD);

      const response = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      expect(response.status).toBe(503);
      const payload = await response.json();
      expect(payload.ok).toBe(false);
      expect(payload.error).toMatch(/GEMINI_API_KEY/i);
      expect(createInteractionMock).not.toHaveBeenCalled();
    });

    it('turns an SDK failure into a safe 503 and records the failed usage', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockRejectedValueOnce(new Error('Gemini exploded: secret detail'));

      const response = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      expect(response.status).toBe(503);
      const payload = await response.json();
      expect(payload.ok).toBe(false);
      expect(payload.error).not.toContain('secret detail');

      const usage = await withOwner((tx) =>
        tx.query<{ operation: string; success: boolean; output_chars: number }>(
          `SELECT operation, success, output_chars FROM public.ai_usage_events`,
        ),
      );
      expect(usage.rows).toEqual([
        { operation: 'topics', success: false, output_chars: 0 },
      ]);

      const topics = await withOwner((tx) =>
        tx.query<{ count: number }>('SELECT count(*)::int AS count FROM public.study_topics'),
      );
      expect(topics.rows[0].count).toBe(0);
    });

    it('rejects an unreadable structured response', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({ id: 'bad', output_text: 'not json at all' });

      const response = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      expect(response.status).toBe(503);
      expect((await response.json()).error).toMatch(/unreadable/i);
    });

    it('records successful usage without logging the lecture text', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      createInteractionMock.mockResolvedValueOnce({ id: 'usage-1', output_text: topicPayload() });

      const response = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      expect(response.status).toBe(200);

      const usage = await withOwner((tx) =>
        tx.query<{
          operation: string;
          model: string;
          material_id: string;
          input_chars: number;
          output_chars: number;
          success: boolean;
        }>(
          `SELECT operation, model, material_id, input_chars, output_chars, success
             FROM public.ai_usage_events`,
        ),
      );
      expect(usage.rows).toHaveLength(1);
      expect(usage.rows[0]).toMatchObject({
        operation: 'topics',
        model: 'gemini-4-hydrogen',
        material_id: fx.pptxId,
        success: true,
      });
      expect(usage.rows[0].input_chars).toBeGreaterThan(0);
      expect(usage.rows[0].output_chars).toBeGreaterThan(0);
      expect(googleGenAIConstructorMock).toHaveBeenCalledWith({
        apiKey: 'test-gemini-key',
        httpOptions: { apiVersion: 'v1beta' },
      });
    });

    it('handles Gemini API 400 errors safely and records failed usage', async () => {
      await signIn(fx.studentA.indexNumber, PASSWORD);
      const apiError = Object.assign(
        new Error("400 The value 'text' is not supported for 'input[0].type' in v1"),
        { name: 'BadRequestError', status: 400 },
      );
      createInteractionMock.mockRejectedValueOnce(apiError);

      const response = await postTopics(
        jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
        params({ id: fx.pptxId }),
      );
      expect(response.status).toBe(503);
      const payload = await response.json();
      expect(payload.ok).toBe(false);
      expect(payload.error).toBe(
        'The AI Study Assistant is temporarily unavailable. Please try again.',
      );
      expect(payload.error).not.toContain('input[0].type');

      const usage = await withOwner((tx) =>
        tx.query<{ operation: string; success: boolean; output_chars: number }>(
          `SELECT operation, success, output_chars FROM public.ai_usage_events`,
        ),
      );
      expect(usage.rows).toEqual([
        { operation: 'topics', success: false, output_chars: 0 },
      ]);
    });

    it('turns a Gemini timeout into a 503 and records failed usage', async () => {
      const previousTimeout = process.env.GEMINI_TIMEOUT_MS;
      process.env.GEMINI_TIMEOUT_MS = '5000';
      await signIn(fx.studentA.indexNumber, PASSWORD);

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        let onGeminiCalled!: () => void;
        const geminiCalled = new Promise<void>((resolve) => {
          onGeminiCalled = resolve;
        });
        createInteractionMock.mockImplementationOnce(() => {
          onGeminiCalled();
          return new Promise(() => {});
        });

        const pending = postTopics(
          jsonRequest(`/api/materials/${fx.pptxId}/study/topics`, 'POST', { refresh: false }),
          params({ id: fx.pptxId }),
        );

        await geminiCalled;
        await vi.advanceTimersByTimeAsync(5_001);
        const response = await pending;
        expect(response.status).toBe(503);
        const payload = await response.json();
        expect(payload.ok).toBe(false);
        expect(payload.error).toMatch(/took too long/i);

        const usage = await withOwner((tx) =>
          tx.query<{ operation: string; success: boolean; output_chars: number }>(
            `SELECT operation, success, output_chars FROM public.ai_usage_events`,
          ),
        );
        expect(usage.rows).toEqual([
          { operation: 'topics', success: false, output_chars: 0 },
        ]);
      } finally {
        vi.useRealTimers();
        if (previousTimeout === undefined) delete process.env.GEMINI_TIMEOUT_MS;
        else process.env.GEMINI_TIMEOUT_MS = previousTimeout;
      }
    });
  });
});
