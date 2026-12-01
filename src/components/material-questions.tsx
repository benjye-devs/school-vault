'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CircleCheck, MessageSquareText, Send, Trash } from 'lucide-react';
import { ConfirmDialog } from '@/components/modal';
import { apiDelete, apiPatch, apiPost } from '@/lib/client';
import { Badge } from '@/components/ui';
import { formatDateTime, roleLabel } from '@/lib/format';
import type { MaterialAnswer, MaterialQuestion } from '@/lib/types';

function authorLabel(name: string | null, role: string | null): string {
  return name?.trim() || roleLabel(role);
}

function AskQuestionForm({ materialId }: { materialId: string }) {
  const router = useRouter();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim()) {
      setError('Please write your question.');
      return;
    }

    setBusy(true);
    setError(null);
    const result = await apiPost(`/api/materials/${materialId}/questions`, { body });
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not send your question.');
      return;
    }

    setBody('');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 rounded-lg border border-line bg-surface p-4">
      <label className="cv-label" htmlFor={`ask-${materialId}`}>
        Ask a question
      </label>
      <textarea
        id={`ask-${materialId}`}
        rows={3}
        className="cv-input resize-y text-sm"
        value={body}
        maxLength={2000}
        onChange={(event) => setBody(event.target.value)}
        placeholder="e.g. What does the lecturer mean by a partial dependency in the third example?"
        disabled={busy}
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-faint">{body.length}/2000</span>
        <button type="submit" className="cv-btn cv-btn-primary px-3 py-1.5 text-sm" disabled={busy}>
          <Send size={15} />
          {busy ? 'Sending…' : 'Post question'}
        </button>
      </div>
      {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
    </form>
  );
}

function AnswerForm({
  questionId,
  disabled,
}: {
  questionId: string;
  disabled: boolean;
}) {
  const router = useRouter();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim()) {
      setError('Please write an answer.');
      return;
    }

    setBusy(true);
    setError(null);
    const result = await apiPost(`/api/questions/${questionId}/answers`, { body });
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not post your answer.');
      return;
    }

    setBody('');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="mt-3 rounded-lg border border-accent/20 bg-accent-soft/40 p-3">
      <label className="cv-label text-xs" htmlFor={`answer-${questionId}`}>
        Answer this question
      </label>
      <textarea
        id={`answer-${questionId}`}
        rows={2}
        className="cv-input resize-y text-sm"
        value={body}
        maxLength={4000}
        onChange={(event) => setBody(event.target.value)}
        placeholder="Write a clear answer for the class."
        disabled={busy || disabled}
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-faint">{body.length}/4000</span>
        <button
          type="submit"
          className="cv-btn cv-btn-primary px-3 py-1.5 text-sm"
          disabled={busy || disabled}
        >
          <Send size={15} />
          {busy ? 'Posting…' : 'Post answer'}
        </button>
      </div>
      {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
    </form>
  );
}

function QuestionItem({
  question,
  currentUserId,
  canAnswer,
  isAdmin,
}: {
  question: MaterialQuestion;
  currentUserId: string;
  canAnswer: boolean;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    { kind: 'question' } | { kind: 'answer'; answer: MaterialAnswer } | null
  >(null);

  const canDeleteQuestion = isAdmin || question.authorId === currentUserId;

  async function toggleResolved() {
    setBusy(true);
    setError(null);
    const result = await apiPatch(`/api/questions/${question.id}`, {
      isResolved: !question.isResolved,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not update the question.');
      return;
    }
    router.refresh();
  }

  async function removeQuestion() {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiDelete(`/api/questions/${question.id}`);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not delete the question.');
      return;
    }
    setPendingDelete(null);
    setSuccess('Question deleted.');
    router.refresh();
  }

  async function removeAnswer(answer: MaterialAnswer) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiDelete(`/api/answers/${answer.id}`);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not delete the answer.');
      return;
    }
    setPendingDelete(null);
    setSuccess('Answer deleted.');
    router.refresh();
  }

  function confirmDelete() {
    const target = pendingDelete;
    setPendingDelete(null);
    if (!target) return;
    if (target.kind === 'question') void removeQuestion();
    if (target.kind === 'answer') void removeAnswer(target.answer);
  }

  return (
    <article id={`question-${question.id}`} className="scroll-mt-20 rounded-lg border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-navy">
            {authorLabel(question.authorName, question.authorRole)}
            <span className="ml-1.5 text-xs font-normal text-faint">
              {roleLabel(question.authorRole)}
            </span>
          </p>
          <p className="text-xs text-faint" suppressHydrationWarning>
            {formatDateTime(question.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {question.isResolved ? (
            <Badge tone="ok">
              <CircleCheck size={12} className="mr-1" />
              Resolved
            </Badge>
          ) : null}
          {canAnswer ? (
            <button
              type="button"
              className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
              disabled={busy}
              onClick={toggleResolved}
            >
              {question.isResolved ? 'Reopen' : 'Mark resolved'}
            </button>
          ) : null}
          {canDeleteQuestion ? (
            <button
              type="button"
              className="cv-btn cv-btn-danger px-2.5 py-1 text-xs"
              disabled={busy}
              onClick={() => setPendingDelete({ kind: 'question' })}
              aria-label="Delete question"
            >
              <Trash size={13} />
            </button>
          ) : null}
        </div>
      </div>

      <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap break-words text-ink">
        {question.body}
      </p>

      {question.isResolved && question.resolvedAt ? (
        <p className="mt-2 text-xs text-ok" suppressHydrationWarning>
          Resolved by {authorLabel(question.resolvedByName, question.resolvedByRole)} ·{' '}
          {formatDateTime(question.resolvedAt)}
        </p>
      ) : null}

      {question.answers.length > 0 ? (
        <ul className="mt-3 space-y-2 border-l-2 border-accent/20 pl-3">
          {question.answers.map((answer) => {
            const canDeleteAnswer = isAdmin || answer.authorId === currentUserId;
            return (
              <li key={answer.id} className="rounded-md bg-surface px-3 py-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-navy">
                      {authorLabel(answer.authorName, answer.authorRole)}
                      <span className="ml-1.5 font-normal text-faint">
                        {roleLabel(answer.authorRole)}
                      </span>
                    </p>
                    <p className="text-xs text-faint" suppressHydrationWarning>
                      {formatDateTime(answer.createdAt)}
                    </p>
                  </div>
                  {canDeleteAnswer ? (
                    <button
                      type="button"
                      className="cv-btn cv-btn-danger px-2 py-0.5 text-xs"
                      disabled={busy}
                      onClick={() => setPendingDelete({ kind: 'answer', answer })}
                      aria-label="Delete answer"
                    >
                      <Trash size={12} />
                    </button>
                  ) : null}
                </div>
                <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-wrap break-words text-ink">
                  {answer.body}
                </p>
              </li>
            );
          })}
        </ul>
      ) : null}

      {canAnswer ? <AnswerForm questionId={question.id} disabled={busy} /> : null}

      {error ? <p role="alert" className="mt-2 text-xs text-danger">{error}</p> : null}
      {success ? <p role="status" className="mt-2 text-xs text-accent">{success}</p> : null}

      {pendingDelete?.kind === 'question' ? (
        <ConfirmDialog
          title="Delete this question?"
          description="Every answer under it will be deleted too."
          message="This cannot be undone. The question and its answers will disappear for the whole class."
          confirmLabel="Delete question"
          busy={busy}
          error={error}
          onConfirm={confirmDelete}
          onClose={() => setPendingDelete(null)}
        />
      ) : null}
      {pendingDelete?.kind === 'answer' ? (
        <ConfirmDialog
          title="Delete this answer?"
          description={pendingDelete.answer.authorName ?? 'Class answer'}
          message="This cannot be undone. The answer will disappear for the whole class."
          confirmLabel="Delete answer"
          busy={busy}
          error={error}
          onConfirm={confirmDelete}
          onClose={() => setPendingDelete(null)}
        />
      ) : null}
    </article>
  );
}

export function MaterialQuestions({
  materialId,
  questions,
  currentUserId,
  canAnswer,
  isAdmin,
}: {
  materialId: string;
  questions: MaterialQuestion[];
  currentUserId: string;
  canAnswer: boolean;
  isAdmin: boolean;
}) {
  const unresolved = questions.filter((question) => !question.isResolved).length;

  return (
    <section className="cv-card scroll-mt-20 p-5" id="questions">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <MessageSquareText size={16} className="text-muted" />
            Questions &amp; answers
            <span className="text-xs font-normal text-faint">
              {questions.length} {questions.length === 1 ? 'question' : 'questions'}
            </span>
          </h2>
          <p className="mt-1 text-sm text-muted">
            {canAnswer
              ? 'Answer questions from the class and mark the ones that are settled.'
              : 'Ask about anything in this material. A course representative or administrator will answer.'}
          </p>
        </div>
        {questions.length > 0 ? (
          <span className="text-xs text-faint">
            {unresolved === 0 ? 'All resolved' : `${unresolved} open`}
          </span>
        ) : null}
      </div>

      <AskQuestionForm materialId={materialId} />

      {questions.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-muted">
          No questions yet. Ask the first one above.
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {questions.map((question) => (
            <li key={question.id}>
              <QuestionItem
                question={question}
                currentUserId={currentUserId}
                canAnswer={canAnswer}
                isAdmin={isAdmin}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
