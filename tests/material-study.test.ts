/**
 * AI Study Assistant integration tests.
 *
 * Exercises the real Next.js route handler, session cookies, PGlite database
 * with row-level security, local file storage, and rate limits, while mocking
 * the `@google/genai` SDK boundary.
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
import { withOwner } from '@/server/db/client';
import { getStorage } from '@/server/storage';
import { RATE_LIMITS } from '@/server/rate-limit';
import type { Actor } from '@/lib/types';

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

import { POST as studyRoute } from '@/app/api/materials/[id]/study/route';

const PASSWORD = 'password123';

function params(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

function jsonRequest(materialId: string, body: unknown): Request {
  return new Request(`http://localhost/api/materials/${materialId}/study`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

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
  const storagePath = `materials/${options.courseId}/${Date.now()}-${filename}`;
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
  student: Actor;
  courseId: string;
  approvedPdfId: string;
  pendingPdfId: string;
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
  const studentAccount = await registerTestStudent({
    indexNumber: 'STU/001',
    password: PASSWORD,
    displayName: 'Ada Student',
  });
  const student = await signIn(studentAccount.indexNumber, PASSWORD);

  const admin = await signIn(adminAccount.indexNumber, PASSWORD);
  const courseId = await createCourse({
    courseCode: 'CS101',
    courseName: 'Algorithms',
  });

  const rep = await signIn(repAccount.indexNumber, PASSWORD);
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

  await signOut();

  return { admin, rep, student, courseId, approvedPdfId, pendingPdfId };
}

describe('AI Study Assistant (/api/materials/[id]/study)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    await createTestDatabase();
  });

  afterAll(async () => {
    await rm('.data/test-storage', { recursive: true, force: true });
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
  });

  beforeEach(async () => {
    await clearDatabase();
    await rm('.data/test-storage', { recursive: true, force: true });
    createInteractionMock.mockReset();
    googleGenAIConstructorMock.mockReset();
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    delete process.env.GEMINI_MODEL;
    fx = await seedFixture();
  });

  it('requires authentication', async () => {
    const response = await studyRoute(
      jsonRequest(fx.approvedPdfId, { mode: 'summary' }),
      params(fx.approvedPdfId),
    );
    expect(response.status).toBe(401);
    expect(createInteractionMock).not.toHaveBeenCalled();
  });

  it('prevents students from studying pending material', async () => {
    await signIn(fx.student.indexNumber, PASSWORD);

    const response = await studyRoute(
      jsonRequest(fx.pendingPdfId, { mode: 'summary' }),
      params(fx.pendingPdfId),
    );
    expect(response.status).toBe(404);
    expect(createInteractionMock).not.toHaveBeenCalled();
  });

  it('allows the uploader to study their own pending material', async () => {
    await signIn(fx.rep.indexNumber, PASSWORD);
    createInteractionMock.mockResolvedValueOnce({
      id: 'int-pending-1',
      output_text: 'Draft summary.',
    });

    const response = await studyRoute(
      jsonRequest(fx.pendingPdfId, { mode: 'summary' }),
      params(fx.pendingPdfId),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toEqual({
      ok: true,
      mode: 'summary',
      text: 'Draft summary.',
      interactionId: 'int-pending-1',
    });
  });

  it('returns 503 cleanly when GEMINI_API_KEY is not configured', async () => {
    delete process.env.GEMINI_API_KEY;
    await signIn(fx.student.indexNumber, PASSWORD);

    const response = await studyRoute(
      jsonRequest(fx.approvedPdfId, { mode: 'summary' }),
      params(fx.approvedPdfId),
    );
    expect(response.status).toBe(503);
    const payload = await response.json();
    expect(payload.ok).toBe(false);
    expect(payload.error).toMatch(/GEMINI_API_KEY/i);
    expect(createInteractionMock).not.toHaveBeenCalled();
  });

  it('validates the request payload', async () => {
    await signIn(fx.student.indexNumber, PASSWORD);

    const emptyQuestion = await studyRoute(
      jsonRequest(fx.approvedPdfId, { mode: 'ask', question: '   ' }),
      params(fx.approvedPdfId),
    );
    expect(emptyQuestion.status).toBe(400);

    const unknownMode = await studyRoute(
      jsonRequest(fx.approvedPdfId, { mode: 'invalid' }),
      params(fx.approvedPdfId),
    );
    expect(unknownMode.status).toBe(400);
    expect(createInteractionMock).not.toHaveBeenCalled();
  });

  it('summarises an approved PDF with Gemini 4 Hydrogen and inline document input', async () => {
    await signIn(fx.student.indexNumber, PASSWORD);
    createInteractionMock.mockResolvedValueOnce({
      id: 'int-summary-1',
      output_text: '## Overview\nBig-O describes upper bounds.',
    });

    const response = await studyRoute(
      jsonRequest(fx.approvedPdfId, { mode: 'summary' }),
      params(fx.approvedPdfId),
    );
    expect(response.status).toBe(200);

    const payload = await response.json();
    expect(payload).toEqual({
      ok: true,
      mode: 'summary',
      text: '## Overview\nBig-O describes upper bounds.',
      interactionId: 'int-summary-1',
    });

    expect(googleGenAIConstructorMock).toHaveBeenCalledWith({
      apiKey: 'test-gemini-key',
      httpOptions: { apiVersion: 'v1beta' },
    });
    expect(createInteractionMock).toHaveBeenCalledTimes(1);
    const call = createInteractionMock.mock.calls[0][0];
    expect(call.model).toBe('gemini-4-hydrogen');
    expect(call.store).toBe(true);
    expect(call.system_instruction).toContain('Algorithms (CS101)');
    expect(call.input[0]).toMatchObject({
      type: 'document',
      mime_type: 'application/pdf',
    });
    expect(typeof call.input[0].data).toBe('string');
    expect(call.input[0].data.length).toBeGreaterThan(10);
  });

  it('generates structured practice quiz questions', async () => {
    await signIn(fx.student.indexNumber, PASSWORD);
    createInteractionMock.mockResolvedValueOnce({
      id: 'int-quiz-1',
      output_text: JSON.stringify({
        questions: [
          {
            question: 'What does Big-O notation describe?',
            options: ['Lower bound', 'Upper bound', 'Exact runtime', 'Memory address'],
            correctIndex: 1,
            explanation: 'Big-O gives an asymptotic upper bound on growth rate.',
          },
        ],
      }),
    });

    const response = await studyRoute(
      jsonRequest(fx.approvedPdfId, { mode: 'quiz' }),
      params(fx.approvedPdfId),
    );
    expect(response.status).toBe(200);

    const payload = await response.json();
    expect(payload.ok).toBe(true);
    expect(payload.mode).toBe('quiz');
    expect(payload.questions).toHaveLength(1);
    expect(payload.questions[0].correctIndex).toBe(1);

    const call = createInteractionMock.mock.calls[0][0];
    expect(call.response_format).toMatchObject({
      type: 'text',
      mime_type: 'application/json',
    });
  });

  it('generates structured flashcards', async () => {
    await signIn(fx.student.indexNumber, PASSWORD);
    createInteractionMock.mockResolvedValueOnce({
      id: 'int-cards-1',
      output_text: JSON.stringify({
        cards: [
          {
            term: 'Big-O',
            definition: 'Asymptotic upper bound on algorithm growth.',
            example: 'Binary search runs in O(log n).',
          },
        ],
      }),
    });

    const response = await studyRoute(
      jsonRequest(fx.approvedPdfId, { mode: 'flashcards' }),
      params(fx.approvedPdfId),
    );
    expect(response.status).toBe(200);

    const payload = await response.json();
    expect(payload.ok).toBe(true);
    expect(payload.mode).toBe('flashcards');
    expect(payload.cards[0].term).toBe('Big-O');
  });

  it('supports stateful follow-up Q&A using previous_interaction_id', async () => {
    await signIn(fx.student.indexNumber, PASSWORD);
    createInteractionMock
      .mockResolvedValueOnce({
        id: 'int-turn-1',
        output_text: 'Big-O is an upper bound.',
      })
      .mockResolvedValueOnce({
        id: 'int-turn-2',
        output_text: 'For example, linear search is O(n).',
      });

    const first = await studyRoute(
      jsonRequest(fx.approvedPdfId, { mode: 'ask', question: 'What is Big-O?' }),
      params(fx.approvedPdfId),
    );
    expect(first.status).toBe(200);
    const firstPayload = await first.json();
    expect(firstPayload.interactionId).toBe('int-turn-1');

    const second = await studyRoute(
      jsonRequest(fx.approvedPdfId, {
        mode: 'ask',
        question: 'Give me an example.',
        previousInteractionId: firstPayload.interactionId,
      }),
      params(fx.approvedPdfId),
    );
    expect(second.status).toBe(200);
    const secondPayload = await second.json();
    expect(secondPayload).toEqual({
      ok: true,
      mode: 'ask',
      answer: 'For example, linear search is O(n).',
      interactionId: 'int-turn-2',
    });

    const secondCall = createInteractionMock.mock.calls[1][0];
    expect(secondCall.previous_interaction_id).toBe('int-turn-1');
    expect(secondCall.input).toBe('Give me an example.');
    expect(secondCall.system_instruction).toContain('Algorithms (CS101)');
  });

  it('uses canonical MIME types for spreadsheets stored as octet-stream', async () => {
    const xlsxId = await createStoredMaterial({
      courseId: fx.courseId,
      uploadedBy: fx.rep.id,
      title: 'Grading Rubric',
      filename: 'rubric.xlsx',
      fileType: 'application/octet-stream',
      bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]),
      status: 'approved',
    });

    await signIn(fx.student.indexNumber, PASSWORD);
    createInteractionMock.mockResolvedValueOnce({
      id: 'int-xlsx-1',
      output_text: 'Spreadsheet summary.',
    });

    const response = await studyRoute(
      jsonRequest(xlsxId, { mode: 'summary' }),
      params(xlsxId),
    );
    expect(response.status).toBe(200);
    const call = createInteractionMock.mock.calls[0][0];
    expect(call.input[0]).toMatchObject({
      type: 'document',
      mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
  });

  it('enforces the AI Study Assistant rate limit', async () => {
    await signIn(fx.student.indexNumber, PASSWORD);
    createInteractionMock.mockResolvedValue({
      id: 'int-rate',
      output_text: 'Summary.',
    });

    for (let i = 0; i < RATE_LIMITS.aiStudy.limit; i += 1) {
      const okRes = await studyRoute(
        jsonRequest(fx.approvedPdfId, { mode: 'summary' }),
        params(fx.approvedPdfId),
      );
      expect(okRes.status).toBe(200);
    }

    const blocked = await studyRoute(
      jsonRequest(fx.approvedPdfId, { mode: 'summary' }),
      params(fx.approvedPdfId),
    );
    expect(blocked.status).toBe(429);
  });

  it('handles Gemini API 400 errors safely without leaking details', async () => {
    await signIn(fx.student.indexNumber, PASSWORD);
    const apiError = Object.assign(
      new Error("400 The value 'text' is not supported for 'input[0].type' in v1"),
      { name: 'BadRequestError', status: 400 },
    );
    createInteractionMock.mockRejectedValueOnce(apiError);

    const response = await studyRoute(
      jsonRequest(fx.approvedPdfId, { mode: 'summary' }),
      params(fx.approvedPdfId),
    );
    expect(response.status).toBe(503);
    const payload = await response.json();
    expect(payload.ok).toBe(false);
    expect(payload.error).toBe('The AI Study Assistant is temporarily unavailable. Please try again.');
    expect(payload.error).not.toContain('input[0].type');
  });
});
