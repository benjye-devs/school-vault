/**
 * Material questions and answers.
 *
 * Questions belong to an approved material. Any signed-in reader may ask;
 * only a representative for that material's course, or an administrator, may
 * answer and resolve. Authors may remove their own content.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  appointRepresentative,
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import { withOwner } from '@/server/db/client';
import type { Actor } from '@/lib/types';

import {
  GET as listQuestionsRoute,
  POST as askQuestionRoute,
} from '@/app/api/materials/[id]/questions/route';
import {
  DELETE as deleteQuestionRoute,
  PATCH as resolveQuestionRoute,
} from '@/app/api/questions/[id]/route';
import { POST as answerQuestionRoute } from '@/app/api/questions/[id]/answers/route';
import { DELETE as deleteAnswerRoute } from '@/app/api/answers/[id]/route';

const PASSWORD = 'password123';

function params(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

function jsonRequest(url: string, body: unknown, method = 'POST'): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function insertMaterial(options: {
  courseId: string;
  uploadedBy: string;
  title: string;
  status?: 'approved' | 'pending';
}): Promise<string> {
  return withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.materials
         (title, course_id, academic_year, semester, storage_path,
          original_filename, file_type, file_size, uploaded_by, status)
       VALUES ($1, $2, '2024/2025', 1, $3, 'week-1.pdf', 'application/pdf', 1024, $4, $5)
       RETURNING id`,
      [
        options.title,
        options.courseId,
        `materials/${options.courseId}/${options.title.replace(/\s+/g, '-')}.pdf`,
        options.uploadedBy,
        options.status ?? 'approved',
      ],
    );
    return result.rows[0].id;
  });
}

async function listQuestions(materialId: string): Promise<
  Array<{
    id: string;
    authorId: string;
    authorName: string | null;
    body: string;
    isResolved: boolean;
    resolvedBy: string | null;
    resolvedByName: string | null;
    answers: Array<{
      id: string;
      authorId: string;
      authorName: string | null;
      body: string;
    }>;
  }>
> {
  const response = await listQuestionsRoute(
    new Request(`http://localhost/api/materials/${materialId}/questions`),
    params(materialId),
  );
  expect(response.status).toBe(200);
  const payload = await response.json();
  return payload.questions;
}

interface Fixture {
  admin: Actor;
  adminId: string;
  rep: Actor;
  repId: string;
  otherRep: Actor;
  otherRepId: string;
  student: Actor;
  studentId: string;
  courseA: string;
  courseB: string;
  materialA: string;
  materialB: string;
}

async function fixture(): Promise<Fixture> {
  const adminAccount = await createAccount({
    indexNumber: 'ADMIN/QA1',
    password: PASSWORD,
    displayName: 'QA Admin',
    role: 'admin',
  });
  const repAccount = await registerTestStudent({
    indexNumber: 'CSC/QA/101',
    password: PASSWORD,
    displayName: 'Course Rep',
  });
  const otherRepAccount = await registerTestStudent({
    indexNumber: 'CSC/QA/102',
    password: PASSWORD,
    displayName: 'Other Rep',
  });
  const studentAccount = await registerTestStudent({
    indexNumber: 'CSC/QA/103',
    password: PASSWORD,
    displayName: 'Ordinary Student',
  });

  const courseA = await createCourse({ courseName: 'Database Systems', courseCode: 'CSC401' });
  const courseB = await createCourse({ courseName: 'Linear Algebra', courseCode: 'MAT202' });
  await appointRepresentative(repAccount.id, [courseA], adminAccount.id);
  await appointRepresentative(otherRepAccount.id, [courseB], adminAccount.id);

  const materialA = await insertMaterial({
    courseId: courseA,
    uploadedBy: adminAccount.id,
    title: 'Normalisation slides',
  });
  const materialB = await insertMaterial({
    courseId: courseB,
    uploadedBy: adminAccount.id,
    title: 'Vector spaces slides',
  });

  signOut();
  const admin = await signIn('ADMIN/QA1', PASSWORD);
  signOut();
  const rep = await signIn('CSC/QA/101', PASSWORD);
  signOut();
  const otherRep = await signIn('CSC/QA/102', PASSWORD);
  signOut();
  const student = await signIn('CSC/QA/103', PASSWORD);
  signOut();

  return {
    admin,
    adminId: adminAccount.id,
    rep,
    repId: repAccount.id,
    otherRep,
    otherRepId: otherRepAccount.id,
    student,
    studentId: studentAccount.id,
    courseA,
    courseB,
    materialA,
    materialB,
  };
}

describe('material questions and answers', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  it('lets a student ask and an assigned representative answer and resolve', async () => {
    const { rep, repId, student, studentId, materialA } = await fixture();

    await signIn('CSC/QA/103', PASSWORD);
    expect(await listQuestions(materialA)).toEqual([]);

    const asked = await askQuestionRoute(
      jsonRequest(`http://localhost/api/materials/${materialA}/questions`, {
        body: '  In the third example, what exactly is the partial dependency?  ',
      }),
      params(materialA),
    );
    expect(asked.status).toBe(201);
    const askedPayload = await asked.json();
    expect(askedPayload.question.body).toBe(
      'In the third example, what exactly is the partial dependency?',
    );
    expect(askedPayload.question.authorId).toBe(student.id);
    expect(askedPayload.question.authorName).toBe('Ordinary Student');
    expect(askedPayload.question.answers).toEqual([]);

    const blank = await askQuestionRoute(
      jsonRequest(`http://localhost/api/materials/${materialA}/questions`, { body: '   ' }),
      params(materialA),
    );
    expect(blank.status).toBe(400);

    signOut();
    await signIn('CSC/QA/101', PASSWORD);
    const questionId = askedPayload.question.id as string;

    const answered = await answerQuestionRoute(
      jsonRequest(`http://localhost/api/questions/${questionId}/answers`, {
        body: 'A partial dependency is when a non-key attribute depends on only part of a composite key.',
      }),
      params(questionId),
    );
    expect(answered.status).toBe(201);
    const answeredPayload = await answered.json();
    expect(answeredPayload.answer.authorId).toBe(rep.id);
    expect(answeredPayload.answer.authorName).toBe('Course Rep');

    const resolved = await resolveQuestionRoute(
      jsonRequest(
        `http://localhost/api/questions/${questionId}`,
        { isResolved: true },
        'PATCH',
      ),
      params(questionId),
    );
    expect(resolved.status).toBe(200);

    const after = await listQuestions(materialA);
    expect(after).toHaveLength(1);
    expect(after[0].isResolved).toBe(true);
    expect(after[0].resolvedBy).toBe(repId);
    expect(after[0].resolvedByName).toBe('Course Rep');
    expect(after[0].answers).toHaveLength(1);
    expect(after[0].answers[0].body).toMatch(/only part of a composite key/);
    expect(after[0].authorId).toBe(studentId);
  });

  it('scopes answering to the material course and blocks students', async () => {
    const { student, materialA, materialB } = await fixture();

    await signIn('CSC/QA/103', PASSWORD);
    const questionA = await askQuestionRoute(
      jsonRequest(`http://localhost/api/materials/${materialA}/questions`, {
        body: 'Can you explain the first normal form?',
      }),
      params(materialA),
    );
    const questionAId = (await questionA.json()).question.id as string;
    const questionB = await askQuestionRoute(
      jsonRequest(`http://localhost/api/materials/${materialB}/questions`, {
        body: 'What is a basis?',
      }),
      params(materialB),
    );
    const questionBId = (await questionB.json()).question.id as string;

    const studentAnswer = await answerQuestionRoute(
      jsonRequest(`http://localhost/api/questions/${questionAId}/answers`, {
        body: 'I think I know this.',
      }),
      params(questionAId),
    );
    expect(studentAnswer.status).toBe(403);

    const studentResolve = await resolveQuestionRoute(
      jsonRequest(
        `http://localhost/api/questions/${questionAId}`,
        { isResolved: true },
        'PATCH',
      ),
      params(questionAId),
    );
    expect(studentResolve.status).toBe(403);
    expect(student.id).toBeTruthy();

    signOut();
    await signIn('CSC/QA/102', PASSWORD);

    // The other representative is assigned to course B, not course A.
    const wrongCourse = await answerQuestionRoute(
      jsonRequest(`http://localhost/api/questions/${questionAId}/answers`, {
        body: 'This is outside my course.',
      }),
      params(questionAId),
    );
    expect(wrongCourse.status).toBe(403);

    const rightCourse = await answerQuestionRoute(
      jsonRequest(`http://localhost/api/questions/${questionBId}/answers`, {
        body: 'A basis is a linearly independent spanning set.',
      }),
      params(questionBId),
    );
    expect(rightCourse.status).toBe(201);

    signOut();
    await signIn('CSC/QA/101', PASSWORD);
    const assignedAnswer = await answerQuestionRoute(
      jsonRequest(`http://localhost/api/questions/${questionAId}/answers`, {
        body: 'First normal form means every column holds a single atomic value.',
      }),
      params(questionAId),
    );
    expect(assignedAnswer.status).toBe(201);
  });

  it('only accepts questions on approved material', async () => {
    const { adminId, courseA } = await fixture();
    const pending = await insertMaterial({
      courseId: courseA,
      uploadedBy: adminId,
      title: 'Unapproved slides',
      status: 'pending',
    });

    await signIn('CSC/QA/103', PASSWORD);
    const hiddenList = await listQuestionsRoute(
      new Request(`http://localhost/api/materials/${pending}/questions`),
      params(pending),
    );
    expect(hiddenList.status).toBe(404);

    const hiddenAsk = await askQuestionRoute(
      jsonRequest(`http://localhost/api/materials/${pending}/questions`, {
        body: 'Can I ask about this?',
      }),
      params(pending),
    );
    expect(hiddenAsk.status).toBe(404);

    signOut();
    await signIn('ADMIN/QA1', PASSWORD);
    const adminList = await listQuestions(pending);
    expect(adminList).toEqual([]);

    const adminAsk = await askQuestionRoute(
      jsonRequest(`http://localhost/api/materials/${pending}/questions`, {
        body: 'Can I ask about this?',
      }),
      params(pending),
    );
    expect(adminAsk.status).toBe(400);
    const payload = await adminAsk.json();
    expect(payload.error).toMatch(/approved material/i);
  });

  it('lets authors remove their own questions and answers, and admins remove any', async () => {
    const { repId, studentId, materialA } = await fixture();

    await signIn('CSC/QA/103', PASSWORD);
    const first = await askQuestionRoute(
      jsonRequest(`http://localhost/api/materials/${materialA}/questions`, {
        body: 'First question',
      }),
      params(materialA),
    );
    const firstId = (await first.json()).question.id as string;

    // A representative cannot delete someone else's question.
    signOut();
    await signIn('CSC/QA/101', PASSWORD);
    const repDelete = await deleteQuestionRoute(
      new Request(`http://localhost/api/questions/${firstId}`, { method: 'DELETE' }),
      params(firstId),
    );
    expect(repDelete.status).toBe(403);

    // The author can.
    signOut();
    await signIn('CSC/QA/103', PASSWORD);
    const authorDelete = await deleteQuestionRoute(
      new Request(`http://localhost/api/questions/${firstId}`, { method: 'DELETE' }),
      params(firstId),
    );
    expect(authorDelete.status).toBe(200);
    expect(await listQuestions(materialA)).toEqual([]);

    // An answer author can remove their own answer.
    const second = await askQuestionRoute(
      jsonRequest(`http://localhost/api/materials/${materialA}/questions`, {
        body: 'Second question',
      }),
      params(materialA),
    );
    const secondId = (await second.json()).question.id as string;

    signOut();
    await signIn('CSC/QA/101', PASSWORD);
    const answered = await answerQuestionRoute(
      jsonRequest(`http://localhost/api/questions/${secondId}/answers`, {
        body: 'An answer from the representative.',
      }),
      params(secondId),
    );
    const answerId = (await answered.json()).answer.id as string;

    signOut();
    await signIn('CSC/QA/103', PASSWORD);
    const studentDeleteAnswer = await deleteAnswerRoute(
      new Request(`http://localhost/api/answers/${answerId}`, { method: 'DELETE' }),
      params(answerId),
    );
    expect(studentDeleteAnswer.status).toBe(403);

    signOut();
    await signIn('CSC/QA/101', PASSWORD);
    const repDeleteAnswer = await deleteAnswerRoute(
      new Request(`http://localhost/api/answers/${answerId}`, { method: 'DELETE' }),
      params(answerId),
    );
    expect(repDeleteAnswer.status).toBe(200);
    expect(repId).toBeTruthy();
    expect(studentId).toBeTruthy();

    // An administrator can remove the whole question.
    signOut();
    await signIn('ADMIN/QA1', PASSWORD);
    const adminDelete = await deleteQuestionRoute(
      new Request(`http://localhost/api/questions/${secondId}`, { method: 'DELETE' }),
      params(secondId),
    );
    expect(adminDelete.status).toBe(200);
    expect(await listQuestions(materialA)).toEqual([]);
  });

  it('requires a signed-in account', async () => {
    const { materialA } = await fixture();
    signOut();

    const list = await listQuestionsRoute(
      new Request(`http://localhost/api/materials/${materialA}/questions`),
      params(materialA),
    );
    expect(list.status).toBe(401);

    const ask = await askQuestionRoute(
      jsonRequest(`http://localhost/api/materials/${materialA}/questions`, {
        body: 'Anonymous question?',
      }),
      params(materialA),
    );
    expect(ask.status).toBe(401);
  });
});
