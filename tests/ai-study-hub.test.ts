/**
 * AI Study Hub (Independent Topic Learning) integration tests.
 *
 * Exercises the real Next.js route handlers, session cookies, PGlite with
 * row-level security, and the shared Gemini client boundary (mocked at `@google/genai`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import { withOwner } from '@/server/db/client';
import { RATE_LIMITS } from '@/server/rate-limit';
import type { Actor } from '@/lib/types';

const { createInteractionMock } = vi.hoisted(() => ({
  createInteractionMock: vi.fn(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: class MockGoogleGenAI {
    interactions = { create: createInteractionMock };
  },
}));

import { POST as startTutor } from '@/app/api/ai-study/tutor/start/route';
import { POST as startSimplify } from '@/app/api/ai-study/simplify/route';
import { GET as getRecent } from '@/app/api/ai-study/recent/route';
import { GET as getContinue } from '@/app/api/ai-study/continue/route';
import { GET as getSession } from '@/app/api/ai-study/session/[sessionId]/route';
import { GET as getChat, POST as postChat } from '@/app/api/ai-study/session/[sessionId]/chat/route';
import { PATCH as patchTopic } from '@/app/api/ai-study/session/[sessionId]/topics/[topicId]/route';
import { POST as postExplanation } from '@/app/api/ai-study/session/[sessionId]/topics/[topicId]/explanations/route';
import { POST as postPreviewDeck } from '@/app/api/ai-study/session/[sessionId]/decks/preview/route';
import { GET as getDecks, POST as postDeck } from '@/app/api/ai-study/session/[sessionId]/decks/route';
import { POST as postReview } from '@/app/api/ai-study/session/[sessionId]/decks/[deckId]/cards/[cardId]/review/route';
import { GET as getQuizzes, POST as postQuiz } from '@/app/api/ai-study/session/[sessionId]/quizzes/route';
import { GET as getQuizAttempt, POST as postSubmitQuiz } from '@/app/api/ai-study/session/[sessionId]/quizzes/[attemptId]/route';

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

function independentTopicMapJson() {
  return JSON.stringify({
    topics: [
      {
        title: 'Asymptotic Upper Bounds',
        description: 'Big-O notation bounds worst-case growth as input size grows.',
        difficulty: 'easy',
        learningObjectives: ['Define Big-O formally', 'Compare common complexity classes'],
        subtopics: [
          {
            title: 'Dominant Terms',
            description: 'Constants and lower-order terms are dropped.',
            sourceRefs: ['Standard curriculum'],
          },
        ],
        sourceRefs: ['Standard curriculum'],
      },
      {
        title: 'Recurrence Relations',
        description: 'Analyze divide-and-conquer algorithms with recurrences.',
        difficulty: 'medium',
        learningObjectives: ['Apply the Master Theorem'],
        subtopics: [],
        sourceRefs: ['Standard curriculum'],
      },
      {
        title: 'Amortized Analysis',
        description: 'Average cost per operation over a worst-case sequence.',
        difficulty: 'hard',
        learningObjectives: ['Use the accounting method'],
        subtopics: [],
        sourceRefs: ['Standard curriculum'],
      },
    ],
  });
}

describe('AI Study Hub (Independent Learning)', () => {
  let studentA: { id: string; indexNumber: string };
  let studentB: { id: string; indexNumber: string };
  let enrolledCourseId: string;
  let unenrolledCourseId: string;
  const previousGeminiKey = process.env.GEMINI_API_KEY;

  beforeAll(async () => {
    await createTestDatabase();
  });

  afterAll(() => {
    if (previousGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousGeminiKey;
  });

  beforeEach(async () => {
    await clearDatabase();
    await signOut();
    createInteractionMock.mockReset();
    process.env.GEMINI_API_KEY = 'test-gemini-key';

    const admin = await createAccount({
      indexNumber: 'ADMIN/HUB',
      password: PASSWORD,
      displayName: 'Admin',
      role: 'admin',
    });
    studentA = await registerTestStudent({
      indexNumber: 'HUB/001',
      password: PASSWORD,
      displayName: 'Student A',
    });
    studentB = await registerTestStudent({
      indexNumber: 'HUB/002',
      password: PASSWORD,
      displayName: 'Student B',
    });

    enrolledCourseId = await createCourse({
      courseName: 'Algorithms',
      courseCode: 'CS201',
      academicYear: '2025/2026',
      semester: 1,
    });
    unenrolledCourseId = await createCourse({
      courseName: 'Databases',
      courseCode: 'CS202',
      academicYear: '2025/2026',
      semester: 1,
    });

    // Enroll studentA only in course1
    await withOwner(async (tx) => {
      await tx.query(
        `INSERT INTO public.course_enrollments (course_id, student_id, created_by)
         VALUES ($1, $2, $3)`,
        [enrolledCourseId, studentA.id, admin.id],
      );
    });
  });

  it('requires authentication and enforces course enrollment authorization', async () => {
    const unauth = await startTutor(
      jsonRequest('/api/ai-study/tutor/start', 'POST', {
        courseId: enrolledCourseId,
        topic: 'Big-O Notation',
      }),
    );
    expect(unauth.status).toBe(401);

    await signIn(studentA.indexNumber, PASSWORD);
    const forbiddenCourse = await startTutor(
      jsonRequest('/api/ai-study/tutor/start', 'POST', {
        courseId: unenrolledCourseId,
        topic: 'SQL Joins',
      }),
    );
    expect(forbiddenCourse.status).toBe(404);
    expect(createInteractionMock).not.toHaveBeenCalled();
  });

  it('supports independent topic creation, explanations, chat, flashcards, quizzes, and ownership isolation', async () => {
    await signIn(studentA.indexNumber, PASSWORD);

    // 1. Start independent session (no material_id)
    createInteractionMock.mockResolvedValueOnce({
      id: 'ind-topics-1',
      output_text: independentTopicMapJson(),
    });

    const startRes = await startSimplify(
      jsonRequest('/api/ai-study/simplify', 'POST', {
        courseId: enrolledCourseId,
        topic: 'Big-O Notation',
        difficulty: 'medium',
      }),
    );
    expect(startRes.status).toBe(200);
    const { sessionId } = (await startRes.json()) as { sessionId: string };
    expect(sessionId).toBeTruthy();

    // 2. Load workspace and verify topics
    const wsRes = await getSession(
      jsonRequest(`/api/ai-study/session/${sessionId}`, 'GET'),
      params({ sessionId }),
    );
    expect(wsRes.status).toBe(200);
    const wsPayload = await wsRes.json();
    expect(wsPayload.workspace.session.materialId).toBeNull();
    expect(wsPayload.workspace.session.topic).toBe('Big-O Notation');
    expect(wsPayload.workspace.topics).toHaveLength(3);
    const firstTopicId = wsPayload.workspace.topics[0].id as string;

    // 3. Simplify subtopic + mark studied
    createInteractionMock.mockResolvedValueOnce({
      id: 'ind-exp-1',
      output_text: JSON.stringify({
        content: 'Big-O measures how runtime scales with input size.',
        terminology: [{ term: 'Asymptotic', definition: 'Behavior for large inputs.' }],
        realWorldExamples: [{ title: 'Phonebook search', explanation: 'Binary search is O(log n).' }],
        examPoints: ['Drop constant factors'],
        summary: 'Focus on the dominant term.',
        sourceRefs: ['Standard curriculum'],
      }),
    });

    const expRes = await postExplanation(
      jsonRequest(`/api/ai-study/session/${sessionId}/topics/${firstTopicId}/explanations`, 'POST', {
        kind: 'simpler',
      }),
      params({ sessionId, topicId: firstTopicId }),
    );
    expect(expRes.status).toBe(200);
    expect((await expRes.json()).explanation.content).toContain('runtime scales');

    const markRes = await patchTopic(
      jsonRequest(`/api/ai-study/session/${sessionId}/topics/${firstTopicId}`, 'PATCH', {
        completed: true,
      }),
      params({ sessionId, topicId: firstTopicId }),
    );
    expect(markRes.status).toBe(200);
    expect((await markRes.json()).topic.completed).toBe(true);

    // 4. Independent AI Tutor chat
    createInteractionMock.mockResolvedValueOnce({
      id: 'ind-chat-1',
      output_text: JSON.stringify({
        lectureAnswer: 'O(n log n) grows faster than O(n) but slower than O(n^2).',
        extraContext: 'Outside the standard curriculum: Merge sort achieves O(n log n) worst case.',
        sourceRefs: ['Standard curriculum'],
      }),
    });

    const chatRes = await postChat(
      jsonRequest(`/api/ai-study/session/${sessionId}/chat`, 'POST', {
        question: 'Compare O(n log n) and O(n^2)',
      }),
      params({ sessionId }),
    );
    expect(chatRes.status).toBe(200);
    expect((await chatRes.json()).answer.lectureContent).toContain('O(n log n)');

    const historyRes = await getChat(
      jsonRequest(`/api/ai-study/session/${sessionId}/chat`, 'GET'),
      params({ sessionId }),
    );
    expect((await historyRes.json()).messages).toHaveLength(2);

    // 5. Flashcards preview, save, and SM-2 review
    createInteractionMock.mockResolvedValueOnce({
      id: 'ind-cards-1',
      output_text: JSON.stringify({
        cards: [
          { front: 'What is Big-O?', back: 'Asymptotic upper bound.', example: 'Linear search is O(n).' },
          { front: 'Binary search complexity', back: 'O(log n)' },
          { front: 'Constant time', back: 'O(1)' },
          { front: 'Quadratic time', back: 'O(n^2)' },
        ],
      }),
    });

    const previewRes = await postPreviewDeck(
      jsonRequest(`/api/ai-study/session/${sessionId}/decks/preview`, 'POST', {
        difficulty: 'medium',
        count: 4,
      }),
      params({ sessionId }),
    );
    expect(previewRes.status).toBe(200);
    const { cards } = await previewRes.json();
    expect(cards).toHaveLength(4);

    const saveDeckRes = await postDeck(
      jsonRequest(`/api/ai-study/session/${sessionId}/decks`, 'POST', {
        name: 'Big-O Deck',
        difficulty: 'medium',
        count: 4,
        cards,
      }),
      params({ sessionId }),
    );
    expect(saveDeckRes.status).toBe(201);
    const savedDeck = (await saveDeckRes.json()).deck;
    expect(savedDeck.cards).toHaveLength(4);

    const reviewRes = await postReview(
      jsonRequest(
        `/api/ai-study/session/${sessionId}/decks/${savedDeck.id}/cards/${savedDeck.cards[0].id}/review`,
        'POST',
        { result: 'knew' },
      ),
      params({ sessionId, deckId: savedDeck.id, cardId: savedDeck.cards[0].id }),
    );
    expect(reviewRes.status).toBe(200);
    expect((await reviewRes.json()).card.timesCorrect).toBe(1);

    const decksRes = await getDecks(
      jsonRequest(`/api/ai-study/session/${sessionId}/decks`, 'GET'),
      params({ sessionId }),
    );
    expect((await decksRes.json()).decks).toHaveLength(1);

    // 6. Practice quiz generate + take + score
    createInteractionMock.mockResolvedValueOnce({
      id: 'ind-quiz-1',
      output_text: JSON.stringify({
        questions: [
          {
            kind: 'mcq',
            question: 'Which is fastest asymptotically?',
            options: ['O(1)', 'O(n)', 'O(n^2)', 'O(2^n)'],
            correctOptionIndex: 0,
            explanation: 'O(1) is constant time.',
          },
          {
            kind: 'true_false',
            question: 'Big-O ignores constant factors.',
            options: ['True', 'False'],
            correctOptionIndex: 0,
            explanation: 'Constants are dropped in asymptotic analysis.',
          },
          {
            kind: 'short_answer',
            question: 'What is the complexity of binary search?',
            options: [],
            acceptedAnswers: ['O(log n)', 'log n'],
            explanation: 'Halving the search space each step yields O(log n).',
          },
        ],
      }),
    });

    const quizRes = await postQuiz(
      jsonRequest(`/api/ai-study/session/${sessionId}/quizzes`, 'POST', {
        difficulty: 'medium',
        count: 3,
        types: ['mcq', 'true_false', 'short_answer'],
      }),
      params({ sessionId }),
    );
    expect(quizRes.status).toBe(201);
    const attemptSummary = (await quizRes.json()).attempt;

    const attemptRes = await getQuizAttempt(
      jsonRequest(`/api/ai-study/session/${sessionId}/quizzes/${attemptSummary.id}`, 'GET'),
      params({ sessionId, attemptId: attemptSummary.id }),
    );
    const attempt = (await attemptRes.json()).attempt;
    expect(attempt.questions).toHaveLength(3);

    const submitRes = await postSubmitQuiz(
      jsonRequest(`/api/ai-study/session/${sessionId}/quizzes/${attempt.id}`, 'POST', {
        answers: [
          { questionId: attempt.questions[0].id, answer: { index: 0 } },
          { questionId: attempt.questions[1].id, answer: { index: 0 } },
          { questionId: attempt.questions[2].id, answer: { text: 'O(log n)' } },
        ],
      }),
      params({ sessionId, attemptId: attempt.id }),
    );
    expect(submitRes.status).toBe(200);
    const scored = (await submitRes.json()).attempt;
    expect(scored.score).toBe(3);
    expect(scored.maxScore).toBe(3);

    const quizzesListRes = await getQuizzes(
      jsonRequest(`/api/ai-study/session/${sessionId}/quizzes`, 'GET'),
      params({ sessionId }),
    );
    expect((await quizzesListRes.json()).attempts).toHaveLength(1);

    // 7. Recent activity and Continue Learning
    const recentRes = await getRecent();
    expect(recentRes.status).toBe(200);
    const recentSessions = (await recentRes.json()).sessions;
    expect(recentSessions).toHaveLength(1);
    expect(recentSessions[0]).toMatchObject({
      id: sessionId,
      type: 'independent',
      topic: 'Big-O Notation',
      courseName: 'Algorithms',
    });

    const continueRes = await getContinue();
    expect(continueRes.status).toBe(200);
    const continueTopics = (await continueRes.json()).topics;
    expect(continueTopics).toHaveLength(1);
    expect(continueTopics[0]).toMatchObject({
      sessionId,
      topic: 'Big-O Notation',
      explanationsCount: 1,
      flashcardDecksCount: 1,
      quizAttemptsCount: 1,
    });

    // 8. Student B cannot access Student A's independent session
    await signIn(studentB.indexNumber, PASSWORD);
    const otherSessionRes = await getSession(
      jsonRequest(`/api/ai-study/session/${sessionId}`, 'GET'),
      params({ sessionId }),
    );
    expect(otherSessionRes.status).toBe(404);

    const otherChatRes = await postChat(
      jsonRequest(`/api/ai-study/session/${sessionId}/chat`, 'POST', { question: 'Hi' }),
      params({ sessionId }),
    );
    expect(otherChatRes.status).toBe(404);
  });

  it('returns 400 for malformed UUID path parameters and enforces shared AI study rate limit', async () => {
    await signIn(studentA.indexNumber, PASSWORD);

    const invalidSession = await getSession(
      jsonRequest('/api/ai-study/session/not-a-uuid', 'GET'),
      params({ sessionId: 'not-a-uuid' }),
    );
    expect(invalidSession.status).toBe(400);

    createInteractionMock.mockResolvedValue({
      id: 'rate-topic',
      output_text: independentTopicMapJson(),
    });

    for (let i = 0; i < RATE_LIMITS.aiStudy.limit; i += 1) {
      const res = await startTutor(
        jsonRequest('/api/ai-study/tutor/start', 'POST', {
          courseId: enrolledCourseId,
          topic: 'Big-O Notation',
        }),
      );
      expect(res.status).toBe(200);
    }

    const blockedAcrossRoute = await startSimplify(
      jsonRequest('/api/ai-study/simplify', 'POST', {
        courseId: enrolledCourseId,
        topic: 'Big-O Notation',
      }),
    );
    expect(blockedAcrossRoute.status).toBe(429);
  });
});
