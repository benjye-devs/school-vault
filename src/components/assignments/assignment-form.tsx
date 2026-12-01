'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays, ClipboardList, FileText, Info } from 'lucide-react';
import { Notice } from '@/components/ui';
import { apiPatch, apiPost } from '@/lib/client';

export interface AssignmentCourseOption {
  id: string;
  courseName: string;
  courseCode: string | null;
}

interface AssignmentFormProps {
  mode: 'create' | 'edit';
  courses: AssignmentCourseOption[];
  initial?: {
    id: string;
    courseId: string;
    title: string;
    instructions: string;
    assignedOn: string;
    dueOn: string;
    status: 'draft' | 'published' | 'archived';
  };
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function AssignmentForm({ mode, courses, initial }: AssignmentFormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [assignedOn, setAssignedOn] = useState(initial?.assignedOn ?? today());
  const [dueOn, setDueOn] = useState(initial?.dueOn ?? '');

  const isEdit = mode === 'edit';
  const archived = initial?.status === 'archived';

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (dueOn && assignedOn && dueOn < assignedOn) {
      setError('The deadline cannot be before the date the assignment was set.');
      return;
    }

    setBusy(true);
    const form = new FormData(event.currentTarget);
    const payload = {
      courseId: String(form.get('courseId') ?? ''),
      title: String(form.get('title') ?? ''),
      instructions: String(form.get('instructions') ?? ''),
      assignedOn: String(form.get('assignedOn') ?? '') || null,
      dueOn: String(form.get('dueOn') ?? ''),
      publish: form.get('publish') === 'on',
    };

    const result =
      mode === 'create'
        ? await apiPost<{ assignment?: { id: string } }>('/api/assignments', payload)
        : await apiPatch<{ assignment?: { id: string } }>(
            `/api/assignments/${initial?.id ?? ''}`,
            {
              title: payload.title,
              instructions: payload.instructions,
              assignedOn: payload.assignedOn,
              dueOn: payload.dueOn,
            },
          );

    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not save the assignment.');
      return;
    }

    const id = result.data?.assignment?.id ?? initial?.id;
    router.push(id ? `/assignments/${id}` : '/assignments/manage');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="cv-card divide-y divide-line overflow-hidden">
      {error ? (
        <div className="p-4 sm:p-5">
          <Notice tone="danger" title="Could not save the assignment">
            {error}
          </Notice>
        </div>
      ) : null}

      <section className="space-y-4 p-4 sm:p-5" aria-labelledby="assignment-course-heading">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <ClipboardList size={17} aria-hidden />
          </span>
          <div>
            <h2 id="assignment-course-heading" className="text-sm font-semibold text-navy">
              1 · Course
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Assignments belong to one course. A course cannot be changed after creation.
            </p>
          </div>
        </div>

        <div>
          <label className="cv-label" htmlFor="courseId">
            Course
          </label>
          {isEdit ? (
            <>
              <input
                id="courseId"
                className="cv-input bg-surface-2/50"
                value={
                  courses.find((course) => course.id === initial?.courseId)?.courseName ??
                  'Current course'
                }
                disabled
                readOnly
              />
              <input type="hidden" name="courseId" value={initial?.courseId ?? ''} />
            </>
          ) : (
            <select
              id="courseId"
              name="courseId"
              className="cv-input"
              required
              defaultValue=""
              disabled={courses.length === 0 || busy}
            >
              <option value="" disabled>
                Choose a course
              </option>
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.courseName}
                  {course.courseCode ? ` (${course.courseCode})` : ''}
                </option>
              ))}
            </select>
          )}
          {courses.length === 0 ? (
            <p className="mt-1.5 text-xs text-danger">
              You are not a representative for any active course, so you cannot set assignments yet.
            </p>
          ) : null}
        </div>
      </section>

      <section className="space-y-4 p-4 sm:p-5" aria-labelledby="assignment-content-heading">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <FileText size={17} aria-hidden />
          </span>
          <div>
            <h2 id="assignment-content-heading" className="text-sm font-semibold text-navy">
              2 · Assignment details
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Keep the title short and write instructions students can follow without asking for
              clarification.
            </p>
          </div>
        </div>

        <div>
          <label className="cv-label" htmlFor="title">
            Title
          </label>
          <input
            id="title"
            name="title"
            className="cv-input"
            defaultValue={initial?.title ?? ''}
            maxLength={200}
            placeholder="e.g. Week 4 reading response"
            required
            disabled={busy}
          />
          <p className="mt-1 text-xs text-faint">Maximum 200 characters.</p>
        </div>

        <div>
          <label className="cv-label" htmlFor="instructions">
            Instructions
          </label>
          <textarea
            id="instructions"
            name="instructions"
            className="cv-input min-h-44 resize-y leading-6"
            defaultValue={initial?.instructions ?? ''}
            maxLength={10000}
            placeholder="What should students read, prepare or bring?"
            required
            disabled={busy}
          />
          <p className="mt-1 text-xs text-faint">
            This is a notice only. Students can read the instructions and download reference files;
            there is no submission form.
          </p>
        </div>
      </section>

      <section className="space-y-4 p-4 sm:p-5" aria-labelledby="assignment-dates-heading">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <CalendarDays size={17} aria-hidden />
          </span>
          <div>
            <h2 id="assignment-dates-heading" className="text-sm font-semibold text-navy">
              3 · Dates
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Use your device’s date picker. The deadline must be on or after the assigned date.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="cv-label" htmlFor="assignedOn">
              Date assigned
            </label>
            <input
              id="assignedOn"
              name="assignedOn"
              type="date"
              className="cv-input"
              value={assignedOn}
              onChange={(event) => setAssignedOn(event.target.value)}
              disabled={busy}
            />
          </div>
          <div>
            <label className="cv-label" htmlFor="dueOn">
              Deadline
            </label>
            <input
              id="dueOn"
              name="dueOn"
              type="date"
              className="cv-input"
              value={dueOn}
              onChange={(event) => setDueOn(event.target.value)}
              min={assignedOn}
              required
              disabled={busy}
            />
            {dueOn && assignedOn && dueOn < assignedOn ? (
              <p role="alert" className="mt-1 text-xs text-danger">
                Choose a deadline on or after {assignedOn}.
              </p>
            ) : null}
          </div>
        </div>

        {isEdit ? (
          <Notice tone={archived ? 'warning' : 'info'}>
            {archived
              ? 'This assignment is archived. Restore it from the assignment page before editing.'
              : 'Saving changes updates the notice for everyone who can see it.'}
          </Notice>
        ) : (
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface-2/30 p-3 text-sm">
            <input
              type="checkbox"
              name="publish"
              className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
              disabled={busy}
            />
            <span>
              <span className="font-medium text-navy">Publish immediately</span>
              <span className="mt-0.5 block text-xs text-muted">
                Leave this unticked to save a private draft and publish it later.
              </span>
            </span>
          </label>
        )}

        {!isEdit && courses.length > 0 ? (
          <p className="flex items-start gap-2 text-xs text-faint">
            <Info size={14} className="mt-0.5 shrink-0" aria-hidden />
            You can add reference attachments after creating the assignment.
          </p>
        ) : null}
      </section>

      <div className="flex flex-col-reverse gap-2 bg-surface-2/20 p-4 sm:flex-row sm:justify-end sm:p-5">
        <button
          type="button"
          className="cv-btn cv-btn-secondary"
          onClick={() => router.back()}
          disabled={busy}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="cv-btn cv-btn-primary"
          disabled={busy || archived || (!isEdit && courses.length === 0)}
        >
          {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create assignment'}
        </button>
      </div>
    </form>
  );
}
