/**
 * Material questions and answers.
 *
 * Students ask questions on an approved material; a course representative for
 * that material's course, or an administrator, answers and can mark the
 * question resolved. The service performs the friendly permission checks and
 * the database policies in migration 0005 are the backstop.
 */
import { randomUUID } from 'node:crypto';
import type { Actor, MaterialAnswer, MaterialQuestion, Role } from '@/lib/types';
import { withActor, type Db } from '@/server/db/client';
import { toBoolean, toIso, toIsoOrNull } from '@/server/db/values';
import { badRequest, forbidden, notFound } from '@/server/errors';
import { getMaterial } from '@/server/services/materials';

const MAX_QUESTION_LENGTH = 2000;
const MAX_ANSWER_LENGTH = 4000;

interface QuestionRow {
  id: string;
  material_id: string;
  author_id: string;
  author_name: string | null;
  author_role: Role | null;
  body: string;
  is_resolved: boolean;
  resolved_by: string | null;
  resolved_name: string | null;
  resolved_role: Role | null;
  resolved_at: unknown;
  created_at: unknown;
  updated_at: unknown;
}

interface AnswerRow {
  id: string;
  question_id: string;
  author_id: string;
  author_name: string | null;
  author_role: Role | null;
  body: string;
  created_at: unknown;
  updated_at: unknown;
}

interface QuestionContextRow {
  id: string;
  material_id: string;
  author_id: string;
  is_resolved: boolean;
  can_manage: boolean;
}

const SELECT_QUESTION = `
  SELECT q.id, q.material_id, q.author_id, q.body, q.is_resolved,
         q.resolved_by, q.resolved_at, q.created_at, q.updated_at,
         author.display_name AS author_name, author.role AS author_role,
         resolver.display_name AS resolved_name, resolver.role AS resolved_role
    FROM public.material_questions q
    LEFT JOIN public.profile_directory author ON author.id = q.author_id
    LEFT JOIN public.profile_directory resolver ON resolver.id = q.resolved_by
`;

const SELECT_ANSWER = `
  SELECT a.id, a.question_id, a.author_id, a.body, a.created_at, a.updated_at,
         author.display_name AS author_name, author.role AS author_role
    FROM public.material_answers a
    JOIN public.material_questions q ON q.id = a.question_id
    LEFT JOIN public.profile_directory author ON author.id = a.author_id
`;

function mapAnswer(row: AnswerRow): MaterialAnswer {
  return {
    id: row.id,
    questionId: row.question_id,
    authorId: row.author_id,
    authorName: row.author_name,
    authorRole: row.author_role,
    body: row.body,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapQuestion(row: QuestionRow, answers: MaterialAnswer[]): MaterialQuestion {
  return {
    id: row.id,
    materialId: row.material_id,
    authorId: row.author_id,
    authorName: row.author_name,
    authorRole: row.author_role,
    body: row.body,
    isResolved: toBoolean(row.is_resolved),
    resolvedBy: row.resolved_by,
    resolvedByName: row.resolved_name,
    resolvedByRole: row.resolved_role,
    resolvedAt: toIsoOrNull(row.resolved_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    answers,
  };
}

function normaliseBody(raw: string, maxLength: number, noun: 'question' | 'answer'): string {
  const body = raw.trim();
  if (!body) {
    throw badRequest(noun === 'question' ? 'Please write your question.' : 'Please write an answer.');
  }
  if (body.length > maxLength) {
    throw badRequest(
      `The ${noun} must be ${maxLength.toLocaleString()} characters or fewer.`,
    );
  }
  return body;
}

async function writeAudit(
  tx: Db,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
  actorId: string,
): Promise<void> {
  await tx.query(`SELECT public.write_audit($1, $2, $3, $4, $5)`, [
    action,
    entityType,
    entityId,
    JSON.stringify(details),
    actorId,
  ]);
}

/**
 * Load a question together with whether the caller may manage it.
 *
 * The joins run under row-level security, so a caller who cannot see the
 * material gets `null` rather than any information about the question.
 */
async function loadQuestionContext(
  actor: Actor,
  questionId: string,
): Promise<QuestionContextRow | null> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<QuestionContextRow>(
      `SELECT q.id, q.material_id, q.author_id, q.is_resolved,
              public.can_manage_material_questions(q.material_id) AS can_manage
         FROM public.material_questions q
         JOIN public.materials m ON m.id = q.material_id
        WHERE q.id = $1`,
      [questionId],
    );
    return result.rows;
  });

  return rows[0] ?? null;
}

/* -------------------------------------------------------------------------- */
/* Queries                                                                      */
/* -------------------------------------------------------------------------- */

export async function listMaterialQuestions(
  actor: Actor,
  materialId: string,
): Promise<MaterialQuestion[]> {
  // Confirm the material exists and is readable before exposing its thread.
  await getMaterial(actor, materialId);

  const rows = await withActor(actor.id, async (tx) => {
    const questions = await tx.query<QuestionRow>(
      `${SELECT_QUESTION}
        WHERE q.material_id = $1
        ORDER BY q.is_resolved ASC, q.created_at DESC`,
      [materialId],
    );
    const answers = await tx.query<AnswerRow>(
      `${SELECT_ANSWER}
        WHERE q.material_id = $1
        ORDER BY a.created_at ASC`,
      [materialId],
    );
    return { questions: questions.rows, answers: answers.rows };
  });

  const answersByQuestion = new Map<string, MaterialAnswer[]>();
  for (const row of rows.answers) {
    const mapped = mapAnswer(row);
    const group = answersByQuestion.get(mapped.questionId);
    if (group) group.push(mapped);
    else answersByQuestion.set(mapped.questionId, [mapped]);
  }

  return rows.questions.map((row) =>
    mapQuestion(row, answersByQuestion.get(row.id) ?? []),
  );
}

/* -------------------------------------------------------------------------- */
/* Asking and answering                                                         */
/* -------------------------------------------------------------------------- */

export async function askQuestion(
  actor: Actor,
  materialId: string,
  rawBody: string,
): Promise<MaterialQuestion> {
  const body = normaliseBody(rawBody, MAX_QUESTION_LENGTH, 'question');
  const material = await getMaterial(actor, materialId);

  if (material.status !== 'approved') {
    throw badRequest('Questions can only be asked on approved material.');
  }

  const id = randomUUID();
  const inserted = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ created_at: unknown; updated_at: unknown }>(
      `INSERT INTO public.material_questions (id, material_id, author_id, body)
       VALUES ($1, $2, $3, $4)
       RETURNING created_at, updated_at`,
      [id, materialId, actor.id, body],
    );
    await writeAudit(
      tx,
      'question.asked',
      'material_question',
      id,
      { materialId, bodyLength: body.length },
      actor.id,
    );
    return result.rows[0];
  });

  return {
    id,
    materialId,
    authorId: actor.id,
    authorName: actor.displayName,
    authorRole: actor.role,
    body,
    isResolved: false,
    resolvedBy: null,
    resolvedByName: null,
    resolvedByRole: null,
    resolvedAt: null,
    createdAt: toIso(inserted.created_at),
    updatedAt: toIso(inserted.updated_at),
    answers: [],
  };
}

export async function answerQuestion(
  actor: Actor,
  questionId: string,
  rawBody: string,
): Promise<MaterialAnswer> {
  const body = normaliseBody(rawBody, MAX_ANSWER_LENGTH, 'answer');
  const question = await loadQuestionContext(actor, questionId);
  if (!question) throw notFound('That question is not available.');
  if (!toBoolean(question.can_manage)) {
    throw forbidden(
      'Only a course representative for this course or an administrator can answer questions.',
    );
  }

  const id = randomUUID();
  const inserted = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ created_at: unknown; updated_at: unknown }>(
      `INSERT INTO public.material_answers (id, question_id, author_id, body)
       VALUES ($1, $2, $3, $4)
       RETURNING created_at, updated_at`,
      [id, questionId, actor.id, body],
    );
    await writeAudit(
      tx,
      'question.answered',
      'material_question',
      questionId,
      { answerId: id, materialId: question.material_id, bodyLength: body.length },
      actor.id,
    );
    return result.rows[0];
  });

  return {
    id,
    questionId,
    authorId: actor.id,
    authorName: actor.displayName,
    authorRole: actor.role,
    body,
    createdAt: toIso(inserted.created_at),
    updatedAt: toIso(inserted.updated_at),
  };
}

/* -------------------------------------------------------------------------- */
/* Resolution and removal                                                       */
/* -------------------------------------------------------------------------- */

export async function setQuestionResolved(
  actor: Actor,
  questionId: string,
  resolved: boolean,
): Promise<void> {
  const question = await loadQuestionContext(actor, questionId);
  if (!question) throw notFound('That question is not available.');
  if (!toBoolean(question.can_manage)) {
    throw forbidden(
      'Only a course representative for this course or an administrator can resolve questions.',
    );
  }

  if (toBoolean(question.is_resolved) === resolved) return;

  await withActor(actor.id, async (tx) => {
    await tx.query(
      `UPDATE public.material_questions
          SET is_resolved = $2,
              resolved_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END,
              resolved_at = CASE WHEN $2 THEN now() ELSE NULL END
        WHERE id = $1`,
      [questionId, resolved, actor.id],
    );
    await writeAudit(
      tx,
      resolved ? 'question.resolved' : 'question.reopened',
      'material_question',
      questionId,
      { materialId: question.material_id },
      actor.id,
    );
  });
}

export async function deleteQuestion(actor: Actor, questionId: string): Promise<void> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ author_id: string; material_id: string }>(
      `SELECT author_id, material_id
         FROM public.material_questions
        WHERE id = $1`,
      [questionId],
    );
    return result.rows;
  });

  const question = rows[0];
  if (!question) throw notFound('That question is not available.');
  if (actor.role !== 'admin' && question.author_id !== actor.id) {
    throw forbidden('You can only delete your own question.');
  }

  await withActor(actor.id, async (tx) => {
    await writeAudit(
      tx,
      'question.deleted',
      'material_question',
      questionId,
      { materialId: question.material_id, authorId: question.author_id },
      actor.id,
    );
    await tx.query('DELETE FROM public.material_questions WHERE id = $1', [questionId]);
  });
}

export async function deleteAnswer(actor: Actor, answerId: string): Promise<void> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ author_id: string; question_id: string }>(
      `SELECT author_id, question_id
         FROM public.material_answers
        WHERE id = $1`,
      [answerId],
    );
    return result.rows;
  });

  const answer = rows[0];
  if (!answer) throw notFound('That answer is not available.');
  if (actor.role !== 'admin' && answer.author_id !== actor.id) {
    throw forbidden('You can only delete your own answer.');
  }

  await withActor(actor.id, async (tx) => {
    await writeAudit(
      tx,
      'answer.deleted',
      'material_answer',
      answerId,
      { questionId: answer.question_id, authorId: answer.author_id },
      actor.id,
    );
    await tx.query('DELETE FROM public.material_answers WHERE id = $1', [answerId]);
  });
}
