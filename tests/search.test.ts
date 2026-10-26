/**
 * Unified academic search.
 *
 * The point of these tests is that one query reaches every kind of academic
 * content while row-level security still decides what the caller may see.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { globalSearch } from '@/server/services/search';
import type { Actor } from '@/lib/types';

const PASSWORD = 'password123';

interface MaterialFixture {
  courseId: string;
  uploaderId: string;
  title: string;
  topic?: string | null;
  description?: string | null;
  status?: 'pending' | 'approved' | 'rejected';
}

async function insertMaterial(fixture: MaterialFixture): Promise<string> {
  return withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.materials
         (title, topic, description, course_id, academic_year, semester,
          storage_path, original_filename, file_type, file_size, uploaded_by, status)
       VALUES ($1, $2, $3, $4, '2024/2025', 1, $5, $6, 'pdf', 1024, $7, $8)
       RETURNING id`,
      [
        fixture.title,
        fixture.topic ?? null,
        fixture.description ?? null,
        fixture.courseId,
        `materials/${crypto.randomUUID()}.pdf`,
        `${fixture.title.toLowerCase().replace(/\s+/g, '-')}.pdf`,
        fixture.uploaderId,
        fixture.status ?? 'approved',
      ],
    );
    return result.rows[0].id;
  });
}

async function insertTimetable(uploaderId: string): Promise<void> {
  await withOwner(async (tx) => {
    await tx.query(
      `INSERT INTO public.timetables
         (title, description, academic_year, semester, storage_path, original_filename,
          file_type, file_size, uploaded_by, status, published_at)
       VALUES ('Semester timetable', 'Lecture halls and times', '2024/2025', 1,
               $1, 'timetable.pdf', 'pdf', 1024, $2, 'active', now())`,
      [`timetables/${crypto.randomUUID()}.pdf`, uploaderId],
    );
    await tx.query(
      `INSERT INTO public.timetables
         (title, description, academic_year, semester, storage_path, original_filename,
          file_type, file_size, uploaded_by, status)
       VALUES ('Draft timetable', 'Not published yet', '2024/2025', 1,
               $1, 'draft.pdf', 'pdf', 1024, $2, 'pending')`,
      [`timetables/${crypto.randomUUID()}.pdf`, uploaderId],
    );
  });
}

async function insertQuestion(
  materialId: string,
  authorId: string,
  body: string,
): Promise<string> {
  return withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.material_questions (material_id, author_id, body)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [materialId, authorId, body],
    );
    return result.rows[0].id;
  });
}

describe('academic search', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  it('finds materials by title, topic, description and course', async () => {
    const admin = await createAccount({
      indexNumber: 'ADMIN/100',
      password: PASSWORD,
      role: 'admin',
    });
    const student = await registerTestStudent({
      indexNumber: 'CSC/2021/300',
      password: PASSWORD,
    });
    const courseId = await createCourse({ courseName: 'Database Systems', courseCode: 'CSC401' });

    await insertMaterial({
      courseId,
      uploaderId: admin.id,
      title: 'Normalisation explained',
      topic: 'Relational design',
      description: 'Third normal form and functional dependencies',
    });
    await insertMaterial({
      courseId,
      uploaderId: admin.id,
      title: 'Sorting algorithms',
      topic: 'Complexity',
      description: 'Merge sort and quicksort',
    });
    // Pending material must never appear in a student's search.
    await insertMaterial({
      courseId,
      uploaderId: admin.id,
      title: 'Database exam answers',
      status: 'pending',
    });

    await signIn('CSC/2021/300', PASSWORD);

    const byTopic = await globalSearch(student as Actor, 'relational design');
    expect(byTopic.materials.map((item) => item.title)).toEqual(['Normalisation explained']);
    expect(byTopic.counts.materials).toBe(1);

    const byDescription = await globalSearch(student as Actor, 'quicksort');
    expect(byDescription.materials.map((item) => item.title)).toEqual(['Sorting algorithms']);

    const byCourse = await globalSearch(student as Actor, 'CSC401');
    expect(byCourse.materials).toHaveLength(2);
    expect(byCourse.courses.map((item) => item.courseName)).toEqual(['Database Systems']);

    const hidden = await globalSearch(student as Actor, 'exam answers');
    expect(hidden.materials).toHaveLength(0);
  });

  it('limits bookmark results to the caller', async () => {
    const admin = await createAccount({
      indexNumber: 'ADMIN/101',
      password: PASSWORD,
      role: 'admin',
    });
    const alice = await registerTestStudent({
      indexNumber: 'CSC/2021/301',
      password: PASSWORD,
    });
    const bob = await registerTestStudent({
      indexNumber: 'CSC/2021/302',
      password: PASSWORD,
    });
    const courseId = await createCourse();
    const materialId = await insertMaterial({
      courseId,
      uploaderId: admin.id,
      title: 'Transaction notes',
    });

    await withOwner(async (tx) => {
      await tx.query(
        'INSERT INTO public.bookmarks (student_id, material_id) VALUES ($1, $2)',
        [alice.id, materialId],
      );
    });

    await signIn('CSC/2021/301', PASSWORD);
    const aliceResults = await globalSearch(alice as Actor, 'transaction', { type: 'bookmarks' });
    expect(aliceResults.bookmarks.map((item) => item.title)).toEqual(['Transaction notes']);
    expect(aliceResults.counts.bookmarks).toBe(1);

    signOut();
    await signIn('CSC/2021/302', PASSWORD);
    const bobResults = await globalSearch(bob as Actor, 'transaction', { type: 'bookmarks' });
    expect(bobResults.bookmarks).toHaveLength(0);
    expect(bobResults.counts.bookmarks).toBe(0);

    // Bob can still find the material itself.
    const materials = await globalSearch(bob as Actor, 'transaction', { type: 'materials' });
    expect(materials.materials.map((item) => item.title)).toEqual(['Transaction notes']);
  });

  it('finds questions by question or answer text and links the material', async () => {
    const admin = await createAccount({
      indexNumber: 'ADMIN/102',
      password: PASSWORD,
      role: 'admin',
    });
    const student = await registerTestStudent({
      indexNumber: 'CSC/2021/303',
      password: PASSWORD,
    });
    const courseId = await createCourse({ courseName: 'Algorithms', courseCode: 'CSC301' });
    const materialId = await insertMaterial({
      courseId,
      uploaderId: admin.id,
      title: 'Greedy algorithms',
    });
    const questionId = await insertQuestion(
      materialId,
      student.id,
      'Why does the greedy choice work for interval scheduling?',
    );

    await withOwner(async (tx) => {
      await tx.query(
        `INSERT INTO public.material_answers (question_id, author_id, body)
         VALUES ($1, $2, 'Because the exchange argument proves it is safe.')`,
        [questionId, admin.id],
      );
    });

    await signIn('CSC/2021/303', PASSWORD);

    const byQuestion = await globalSearch(student as Actor, 'interval scheduling');
    expect(byQuestion.questions).toHaveLength(1);
    expect(byQuestion.questions[0].materialId).toBe(materialId);
    expect(byQuestion.questions[0].materialTitle).toBe('Greedy algorithms');
    expect(byQuestion.questions[0].answerCount).toBe(1);

    const byAnswer = await globalSearch(student as Actor, 'exchange argument');
    expect(byAnswer.questions).toHaveLength(1);
    expect(byAnswer.questions[0].id).toBe(questionId);

    // A questions-only search leaves the other groups out of the payload.
    const filtered = await globalSearch(student as Actor, 'interval scheduling', {
      type: 'questions',
    });
    expect(filtered.questions).toHaveLength(1);
    expect(filtered.materials).toHaveLength(0);
    expect(filtered.courses).toHaveLength(0);
    expect(filtered.counts.questions).toBe(1);
  });

  it('shows published timetables to students and hides draft proposals', async () => {
    const admin = await createAccount({
      indexNumber: 'ADMIN/103',
      password: PASSWORD,
      role: 'admin',
    });
    await registerTestStudent({
      indexNumber: 'CSC/2021/304',
      password: PASSWORD,
    });
    await insertTimetable(admin.id);

    const student = await signIn('CSC/2021/304', PASSWORD);
    const results = await globalSearch(student, 'timetable');

    expect(results.timetables.map((item) => item.title)).toEqual(['Semester timetable']);
    expect(results.counts.timetables).toBe(1);
  });

  it('returns nothing for a blank query', async () => {
    const student = await registerTestStudent({
      indexNumber: 'CSC/2021/306',
      password: PASSWORD,
    });
    const results = await globalSearch(student as Actor, '   ');
    expect(results.counts.total).toBe(0);
    expect(results.materials).toHaveLength(0);
  });
});
