/**
 * Course Material & Slide/Page Selection tests for AI Study Hub.
 *
 * Verifies:
 * - Course material listing and approved-only filtering
 * - Cross-course and unauthorized material access prevention
 * - PPTX slide and PDF page section extraction
 * - Invalid page/slide number rejection
 * - Section isolation passed into AI Tutor, Simplify Topic, Flashcards, and Quiz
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
import { pptxBuffer } from './office';
import { withOwner } from '@/server/db/client';
import { getStorage } from '@/server/storage';
import { clearStudySourceCache } from '@/server/services/study-ai';

const { createInteractionMock } = vi.hoisted(() => ({
  createInteractionMock: vi.fn(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: class MockGoogleGenAI {
    interactions = { create: createInteractionMock };
  },
}));

import { GET as listCourseMaterials } from '@/app/api/ai-study/materials/route';
import { GET as getMaterialSections } from '@/app/api/ai-study/materials/[materialId]/sections/route';
import { POST as postTopics } from '@/app/api/materials/[id]/study/topics/route';
import { POST as postExplanation } from '@/app/api/materials/[id]/study/topics/[topicId]/explanations/route';
import { POST as postPreviewDeck } from '@/app/api/materials/[id]/study/decks/preview/route';
import { POST as postQuiz } from '@/app/api/materials/[id]/study/quizzes/route';
import { POST as postChat } from '@/app/api/materials/[id]/study/chat/route';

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

let seq = 0;

async function storeMaterial(options: {
  courseId: string;
  uploadedBy: string;
  title: string;
  description?: string;
  filename: string;
  fileType: string;
  bytes: Buffer;
  status: 'approved' | 'pending' | 'rejected';
}): Promise<string> {
  seq += 1;
  const storagePath = `materials/${options.courseId}/${Date.now()}-${seq}-${options.filename}`;
  await getStorage().put(storagePath, options.bytes, options.fileType);

  return withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.materials
         (title, description, course_id, academic_year, semester, storage_path,
          original_filename, file_type, file_size, uploaded_by, status)
       VALUES ($1, $2, $3, '2025/2026', 1, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        options.title,
        options.description ?? null,
        options.courseId,
        storagePath,
        options.filename,
        options.fileType,
        options.bytes.length,
        options.uploadedBy,
        options.status,
      ],
    );
    return result.rows[0].id;
  });
}

describe('AI Study Hub — Course Material & Slide/Page Selection', () => {
  let student: { id: string; indexNumber: string };
  let enrolledCourseId: string;
  let otherCourseId: string;
  let approvedPptxId: string;
  let pendingPptxId: string;
  let otherCoursePdfId: string;
  let scannedPdfId: string;
  const previousGeminiKey = process.env.GEMINI_API_KEY;

  beforeAll(async () => {
    await createTestDatabase();
  });

  afterAll(async () => {
    if (previousGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousGeminiKey;
    await rm('.local-storage-test', { recursive: true, force: true }).catch(() => undefined);
  });

  beforeEach(async () => {
    await clearDatabase();
    clearStudySourceCache();
    await signOut();
    createInteractionMock.mockReset();
    process.env.GEMINI_API_KEY = 'test-gemini-key';

    const admin = await createAccount({
      indexNumber: 'ADMIN/MAT',
      password: PASSWORD,
      displayName: 'Admin',
      role: 'admin',
    });
    student = await registerTestStudent({
      indexNumber: 'MAT/001',
      password: PASSWORD,
      displayName: 'Student',
    });

    enrolledCourseId = await createCourse({
      courseName: 'Operating Systems',
      courseCode: 'CS301',
      academicYear: '2025/2026',
      semester: 1,
    });
    otherCourseId = await createCourse({
      courseName: 'Compilers',
      courseCode: 'CS302',
      academicYear: '2025/2026',
      semester: 1,
    });

    await withOwner(async (tx) => {
      await tx.query(
        `INSERT INTO public.course_enrollments (course_id, student_id, created_by)
         VALUES ($1, $2, $3)`,
        [enrolledCourseId, student.id, admin.id],
      );
    });

    approvedPptxId = await storeMaterial({
      courseId: enrolledCourseId,
      uploadedBy: admin.id,
      title: 'Week 2: Processes and Threads',
      description: 'Covers process states and thread scheduling.',
      filename: 'week2-processes.pptx',
      fileType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      bytes: pptxBuffer(),
      status: 'approved',
    });

    pendingPptxId = await storeMaterial({
      courseId: enrolledCourseId,
      uploadedBy: admin.id,
      title: 'Draft Midterm Solutions',
      filename: 'draft.pptx',
      fileType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      bytes: pptxBuffer(),
      status: 'pending',
    });

    scannedPdfId = await storeMaterial({
      courseId: enrolledCourseId,
      uploadedBy: admin.id,
      title: 'Scanned Notes',
      filename: 'scanned.pdf',
      fileType: 'application/pdf',
      bytes: samplePdf('scanned'),
      status: 'approved',
    });

    otherCoursePdfId = await storeMaterial({
      courseId: otherCourseId,
      uploadedBy: admin.id,
      title: 'Lexical Analysis',
      filename: 'lexer.pdf',
      fileType: 'application/pdf',
      bytes: samplePdf('lexer'),
      status: 'approved',
    });
  });

  it('lists only approved materials in authorized courses and blocks cross-course access', async () => {
    const unauth = await listCourseMaterials(
      jsonRequest(`/api/ai-study/materials?courseId=${enrolledCourseId}`, 'GET'),
    );
    expect(unauth.status).toBe(401);

    await signIn(student.indexNumber, PASSWORD);

    const res = await listCourseMaterials(
      jsonRequest(`/api/ai-study/materials?courseId=${enrolledCourseId}`, 'GET'),
    );
    expect(res.status).toBe(200);
    const payload = await res.json();
    const ids = payload.materials.map((m: { id: string }) => m.id);
    expect(ids).toContain(approvedPptxId);
    expect(ids).toContain(scannedPdfId);
    expect(ids).not.toContain(pendingPptxId);
    expect(ids).not.toContain(otherCoursePdfId);
    expect(payload.materials[0].storagePath).toBeUndefined();

    // Search & fileType filter
    const filtered = await listCourseMaterials(
      jsonRequest(`/api/ai-study/materials?courseId=${enrolledCourseId}&q=Processes&fileType=pptx`, 'GET'),
    );
    expect(filtered.status).toBe(200);
    expect((await filtered.json()).materials).toHaveLength(1);

    // Cross-course attempt
    const crossCourse = await listCourseMaterials(
      jsonRequest(`/api/ai-study/materials?courseId=${otherCourseId}`, 'GET'),
    );
    expect(crossCourse.status).toBe(404);
  });

  it('extracts PPTX slides, reports full-document fallback for scanned PDFs, and blocks unauthorized sections', async () => {
    await signIn(student.indexNumber, PASSWORD);

    const pptxSections = await getMaterialSections(
      jsonRequest(`/api/ai-study/materials/${approvedPptxId}/sections`, 'GET'),
      params({ materialId: approvedPptxId }),
    );
    expect(pptxSections.status).toBe(200);
    const pptxPayload = await pptxSections.json();
    expect(pptxPayload.supported).toBe(true);
    expect(pptxPayload.supportsSectionSelection).toBe(true);
    expect(pptxPayload.sectionType).toBe('slide');
    expect(pptxPayload.sections.length).toBeGreaterThanOrEqual(2);
    expect(pptxPayload.sections[1].ref).toBe('Slide 2');
    expect(pptxPayload.sections[1].preview.length).toBeGreaterThan(0);

    // Scanned PDF cannot isolate pages
    const scannedSections = await getMaterialSections(
      jsonRequest(`/api/ai-study/materials/${scannedPdfId}/sections`, 'GET'),
      params({ materialId: scannedPdfId }),
    );
    expect(scannedSections.status).toBe(200);
    const scannedPayload = await scannedSections.json();
    expect(scannedPayload.supported).toBe(true);
    expect(scannedPayload.supportsSectionSelection).toBe(false);
    expect(scannedPayload.sectionType).toBe('full');

    // Pending material is blocked for students
    const pendingRes = await getMaterialSections(
      jsonRequest(`/api/ai-study/materials/${pendingPptxId}/sections`, 'GET'),
      params({ materialId: pendingPptxId }),
    );
    expect(pendingRes.status).toBe(404);

    // Unauthenticated request is blocked
    await signOut();
    const unauthSections = await getMaterialSections(
      jsonRequest(`/api/ai-study/materials/${approvedPptxId}/sections`, 'GET'),
      params({ materialId: approvedPptxId }),
    );
    expect(unauthSections.status).toBe(401);
  });

  it('isolates the selected slide across Simplify, Flashcards, Quiz, and AI Tutor, and rejects invalid slide numbers', async () => {
    await signIn(student.indexNumber, PASSWORD);

    // Invalid slide number (out of range) -> 400
    const invalidSection = await postChat(
      jsonRequest(`/api/materials/${approvedPptxId}/study/chat`, 'POST', {
        question: 'Explain this slide',
        section: 99,
      }),
      params({ id: approvedPptxId }),
    );
    expect(invalidSection.status).toBe(400);
    expect(createInteractionMock).not.toHaveBeenCalled();

    // Invalid slide number (0) -> 400 Zod validation
    const zeroSection = await postChat(
      jsonRequest(`/api/materials/${approvedPptxId}/study/chat`, 'POST', {
        question: 'Explain this slide',
        section: 0,
      }),
      params({ id: approvedPptxId }),
    );
    expect(zeroSection.status).toBe(400);

    // 1. Simplify Topic focused on Slide 2
    createInteractionMock.mockResolvedValueOnce({
      id: 'sec-topics',
      output_text: JSON.stringify({
        topics: [
          {
            title: 'Thread Scheduling',
            description: 'Kernel threads vs user-level threads.',
            difficulty: 'medium',
            learningObjectives: ['Compare kernel and user threads'],
            subtopics: [],
            sourceRefs: ['Slide 2'],
          },
        ],
      }),
    });

    const topicsRes = await postTopics(
      jsonRequest(`/api/materials/${approvedPptxId}/study/topics`, 'POST', {
        refresh: true,
        section: 2,
        difficulty: 'easy',
      }),
      params({ id: approvedPptxId }),
    );
    expect(topicsRes.status).toBe(200);
    const topicsData = await topicsRes.json();
    const topicId = topicsData.topics[0].id as string;

    const topicsCall = createInteractionMock.mock.calls[0][0];
    expect(topicsCall.input[0].text).toContain('[Slide 2]');
    expect(topicsCall.input[0].text).not.toContain('[Slide 1]');

    // Explanation focused on Slide 2
    createInteractionMock.mockResolvedValueOnce({
      id: 'sec-exp',
      output_text: JSON.stringify({
        content: 'User-level threads are managed in user space.',
        terminology: [],
        realWorldExamples: [],
        examPoints: [],
        summary: 'Threads share address space.',
        sourceRefs: ['Slide 2'],
      }),
    });

    const expRes = await postExplanation(
      jsonRequest(`/api/materials/${approvedPptxId}/study/topics/${topicId}/explanations`, 'POST', {
        kind: 'simpler',
        section: 2,
        difficulty: 'easy',
      }),
      params({ id: approvedPptxId, topicId }),
    );
    expect(expRes.status).toBe(200);
    expect(createInteractionMock.mock.calls[1][0].input[0].text).toContain('[Slide 2]');
    expect(createInteractionMock.mock.calls[1][0].input[0].text).not.toContain('[Slide 1]');

    // 2. Flashcards focused on Slide 2
    createInteractionMock.mockResolvedValueOnce({
      id: 'sec-cards',
      output_text: JSON.stringify({
        cards: [
          { front: 'Kernel threads', back: 'Managed by OS kernel.', sourceRef: 'Slide 2' },
          { front: 'User threads', back: 'Managed in user space.', sourceRef: 'Slide 2' },
          { front: 'Thread benefit', back: 'Fast context switch.', sourceRef: 'Slide 2' },
          { front: 'Shared memory', back: 'Threads share heap.', sourceRef: 'Slide 2' },
        ],
      }),
    });

    const cardsRes = await postPreviewDeck(
      jsonRequest(`/api/materials/${approvedPptxId}/study/decks/preview`, 'POST', {
        difficulty: 'medium',
        count: 4,
        section: 2,
      }),
      params({ id: approvedPptxId }),
    );
    expect(cardsRes.status).toBe(200);
    expect(createInteractionMock.mock.calls[2][0].input[0].text).toContain('[Slide 2]');
    expect(createInteractionMock.mock.calls[2][0].input[0].text).not.toContain('[Slide 1]');

    // 3. Quiz focused on Slide 2
    createInteractionMock.mockResolvedValueOnce({
      id: 'sec-quiz',
      output_text: JSON.stringify({
        questions: [
          {
            kind: 'mcq',
            question: 'Who schedules kernel threads?',
            options: ['OS kernel', 'Browser', 'Compiler', 'Linker'],
            correctOptionIndex: 0,
            explanation: 'Kernel threads are scheduled by the OS.',
            sourceRef: 'Slide 2',
          },
        ],
      }),
    });

    const quizRes = await postQuiz(
      jsonRequest(`/api/materials/${approvedPptxId}/study/quizzes`, 'POST', {
        difficulty: 'medium',
        count: 3,
        types: ['mcq'],
        section: 2,
      }),
      params({ id: approvedPptxId }),
    );
    expect(quizRes.status).toBe(201);
    expect(createInteractionMock.mock.calls[3][0].input[0].text).toContain('[Slide 2]');
    expect(createInteractionMock.mock.calls[3][0].input[0].text).not.toContain('[Slide 1]');

    // 4. AI Tutor chat focused on Slide 2
    createInteractionMock.mockResolvedValueOnce({
      id: 'sec-chat',
      output_text: JSON.stringify({
        lectureAnswer: 'Slide 2 compares kernel threads and user-level threads.',
        extraContext: '',
        sourceRefs: ['Slide 2'],
      }),
    });

    const chatRes = await postChat(
      jsonRequest(`/api/materials/${approvedPptxId}/study/chat`, 'POST', {
        question: 'Explain this slide',
        section: 2,
      }),
      params({ id: approvedPptxId }),
    );
    expect(chatRes.status).toBe(200);
    expect(createInteractionMock.mock.calls[4][0].input[0].text).toContain('[Slide 2]');
    expect(createInteractionMock.mock.calls[4][0].input[0].text).not.toContain('[Slide 1]');
  });
});
