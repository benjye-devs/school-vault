'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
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

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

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

  const isEdit = mode === 'edit';
  const archived = initial?.status === 'archived';

  return (
    <form onSubmit={onSubmit} className="cv-card space-y-4 p-5">
      {error ? (
        <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <div>
        <label className="cv-label" htmlFor="courseId">
          Course
        </label>
        {isEdit ? (
          <input
            id="courseId"
            className="cv-input"
            value={
              courses.find((course) => course.id === initial?.courseId)?.courseName ??
              'Current course'
            }
            disabled
          />
        ) : (
          <select id="courseId" name="courseId" className="cv-input" required defaultValue="">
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
          <p className="mt-1 text-xs text-danger">
            You are not a representative for any active course, so you cannot set assignments yet.
          </p>
        ) : null}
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
          required
        />
      </div>

      <div>
        <label className="cv-label" htmlFor="instructions">
          Instructions
        </label>
        <textarea
          id="instructions"
          name="instructions"
          className="cv-input min-h-40 resize-y"
          defaultValue={initial?.instructions ?? ''}
          maxLength={10000}
          required
        />
        <p className="mt-1 text-xs text-faint">
          Describe the work, the reading and what students should bring. Students cannot submit
          anything here — this is a notice only.
        </p>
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
            defaultValue={initial?.assignedOn ?? today()}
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
            defaultValue={initial?.dueOn ?? ''}
            min={initial?.assignedOn ?? today()}
            required
          />
        </div>
      </div>

      {isEdit ? (
        <p className="text-xs text-faint">
          {archived
            ? 'This assignment is archived. Restore it before editing.'
            : 'Saving changes updates the notice for everyone who can see it.'}
        </p>
      ) : (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="publish" className="mt-1" />
          <span>
            Publish immediately
            <span className="block text-xs text-faint">
              Leave this unticked to save a draft only you can see.
            </span>
          </span>
        </label>
      )}

      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <button type="submit" className="cv-btn cv-btn-primary" disabled={busy || archived}>
          {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create assignment'}
        </button>
        <button type="button" className="cv-btn cv-btn-secondary" onClick={() => router.back()}>
          Cancel
        </button>
      </div>
    </form>
  );
}
