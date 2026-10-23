'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiDelete, apiPatch, apiPost } from '@/lib/client';

export function CreateCourseForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const form = new FormData(event.currentTarget);
    const result = await apiPost('/api/courses', {
      courseName: String(form.get('courseName') ?? ''),
      courseCode: String(form.get('courseCode') ?? '') || null,
      academicYear: String(form.get('academicYear') ?? ''),
      semester: Number.parseInt(String(form.get('semester') ?? '1'), 10),
      description: String(form.get('description') ?? '') || null,
      lecturerName: String(form.get('lecturerName') ?? '') || null,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not create the course.');
      return;
    }

    setOpen(false);
    (event.target as HTMLFormElement).reset();
    router.refresh();
  }

  if (!open) {
    return (
      <button type="button" className="cv-btn cv-btn-primary" onClick={() => setOpen(true)}>
        Add a course
      </button>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-navy/40 p-4 sm:items-center sm:p-8"
      onClick={() => {
        if (!busy) setOpen(false);
      }}
    >
      <form
        onSubmit={onSubmit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-course-title"
        className="cv-card w-full max-w-lg p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 id="new-course-title" className="text-sm font-semibold">
            New course
          </h2>
          <button
            type="button"
            className="cv-btn cv-btn-ghost px-2"
            onClick={() => setOpen(false)}
            disabled={busy}
          >
            Cancel
          </button>
        </div>

        <div className="mt-3 space-y-3">
          {error ? <p className="text-xs text-danger">{error}</p> : null}

          <div>
            <label className="cv-label text-xs" htmlFor="courseName">
              Course name
            </label>
            <input
              id="courseName"
              name="courseName"
              className="cv-input"
              placeholder="e.g. Database Systems"
              required
              autoFocus
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="cv-label text-xs" htmlFor="courseCode">
                Code
              </label>
              <input id="courseCode" name="courseCode" className="cv-input" placeholder="CSC401" />
            </div>
            <div>
              <label className="cv-label text-xs" htmlFor="academicYear">
                Academic year
              </label>
              <input
                id="academicYear"
                name="academicYear"
                className="cv-input"
                placeholder="e.g. 2026/2027"
                required
              />
            </div>
            <div>
              <label className="cv-label text-xs" htmlFor="semester">
                Semester
              </label>
              <select id="semester" name="semester" className="cv-input" defaultValue="1">
                <option value="1">Semester 1</option>
                <option value="2">Semester 2</option>
                <option value="3">Semester 3</option>
              </select>
            </div>
          </div>

          <div>
            <label className="cv-label text-xs" htmlFor="lecturerName">
              Lecturer
            </label>
            <input id="lecturerName" name="lecturerName" className="cv-input" />
          </div>

          <div>
            <label className="cv-label text-xs" htmlFor="description">
              Description
            </label>
            <textarea id="description" name="description" rows={2} className="cv-input resize-y" />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button type="submit" className="cv-btn cv-btn-primary" disabled={busy}>
              {busy ? 'Creating…' : 'Create course'}
            </button>
            <button
              type="button"
              className="cv-btn cv-btn-secondary"
              onClick={() => setOpen(false)}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

export function DeleteCourseButton({
  courseId,
  courseName,
  materialCount,
}: {
  courseId: string;
  courseName: string;
  materialCount: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    const warning =
      materialCount > 0
        ? `Delete "${courseName}" and its ${materialCount} material file${materialCount === 1 ? '' : 's'}?\n\nThe stored files are removed for everyone. This cannot be undone.`
        : `Delete "${courseName}"?\n\nThis cannot be undone.`;
    if (!window.confirm(warning)) return;

    setBusy(true);
    setError(null);
    const result = await apiDelete(`/api/courses/${courseId}`, { force: true });
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not delete the course.');
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        className="cv-btn cv-btn-danger px-2 py-1 text-xs"
        disabled={busy}
        onClick={remove}
      >
        {busy ? 'Deleting…' : 'Delete'}
      </button>
      {error ? <span className="max-w-56 text-xs text-danger">{error}</span> : null}
    </div>
  );
}

export function ArchiveCourseButton({
  courseId,
  archived,
}: {
  courseId: string;
  archived: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    const result = await apiPatch(`/api/courses/${courseId}`, { archived: !archived });
    setBusy(false);
    if (result.ok) router.refresh();
  }

  return (
    <button
      type="button"
      className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
      disabled={busy}
      onClick={toggle}
    >
      {archived ? 'Restore' : 'Archive'}
    </button>
  );
}
