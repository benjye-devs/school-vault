'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog, Modal } from '@/components/modal';
import { apiDelete, apiPatch, apiPost } from '@/lib/client';

export function CreateCourseForm({ academicYears = [] }: { academicYears?: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);

    const form = event.currentTarget;
    const formData = new FormData(form);
    const result = await apiPost('/api/courses', {
      courseName: String(formData.get('courseName') ?? ''),
      courseCode: String(formData.get('courseCode') ?? '') || null,
      academicYear: String(formData.get('academicYear') ?? ''),
      semester: Number.parseInt(String(formData.get('semester') ?? '1'), 10),
      description: String(formData.get('description') ?? '') || null,
      lecturerName: String(formData.get('lecturerName') ?? '') || null,
      programme: String(formData.get('programme') ?? '') || null,
      level: String(formData.get('level') ?? '') || null,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not create the course.');
      return;
    }

    form.reset();
    setOpen(false);
    setSuccess('Course created.');
    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        className="cv-btn cv-btn-primary"
        onClick={() => {
          setError(null);
          setSuccess(null);
          setOpen(true);
        }}
      >
        Add a course
      </button>
      {success ? <span className="text-xs text-accent">{success}</span> : null}

      {open ? (
        <Modal
          title="New course"
          description="Courses structure the library, uploads and assignments. You can enrol representatives after creating it."
          onClose={() => {
            if (!busy) setOpen(false);
          }}
          footer={
            <>
              <button
                type="button"
                className="cv-btn cv-btn-secondary"
                onClick={() => setOpen(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="submit"
                form="new-course-form"
                className="cv-btn cv-btn-primary"
                disabled={busy}
              >
                {busy ? 'Creating…' : 'Create course'}
              </button>
            </>
          }
        >
          <form id="new-course-form" onSubmit={onSubmit} className="space-y-4">
            {error ? (
              <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger">
                {error}
              </p>
            ) : null}

            <div>
              <label className="cv-label" htmlFor="courseName">
                Course name
              </label>
              <input
                id="courseName"
                name="courseName"
                className="cv-input"
                placeholder="e.g. Database Systems"
                maxLength={200}
                required
                autoFocus
                disabled={busy}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="cv-label" htmlFor="courseCode">
                  Code <span className="font-normal text-faint">(optional)</span>
                </label>
                <input
                  id="courseCode"
                  name="courseCode"
                  className="cv-input font-mono"
                  placeholder="CSC401"
                  maxLength={40}
                  disabled={busy}
                />
              </div>
              <div>
                <label className="cv-label" htmlFor="academicYear">
                  Academic year
                </label>
                <input
                  id="academicYear"
                  name="academicYear"
                  className="cv-input"
                  placeholder="e.g. 2026/2027"
                  list="course-academic-years"
                  maxLength={40}
                  required
                  disabled={busy}
                />
                {academicYears.length > 0 ? (
                  <datalist id="course-academic-years">
                    {academicYears.map((year) => (
                      <option key={year} value={year} />
                    ))}
                  </datalist>
                ) : null}
              </div>
              <div>
                <label className="cv-label" htmlFor="semester">
                  Semester
                </label>
                <select
                  id="semester"
                  name="semester"
                  className="cv-input"
                  defaultValue="1"
                  disabled={busy}
                >
                  <option value="1">Semester 1</option>
                  <option value="2">Semester 2</option>
                  <option value="3">Semester 3</option>
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="cv-label" htmlFor="programme">
                  Programme <span className="font-normal text-faint">(optional)</span>
                </label>
                <input
                  id="programme"
                  name="programme"
                  className="cv-input"
                  placeholder="e.g. BSc Information Technology"
                  maxLength={160}
                  disabled={busy}
                />
              </div>
              <div>
                <label className="cv-label" htmlFor="level">
                  Level <span className="font-normal text-faint">(optional)</span>
                </label>
                <input
                  id="level"
                  name="level"
                  className="cv-input"
                  placeholder="e.g. 300"
                  maxLength={60}
                  disabled={busy}
                />
              </div>
            </div>

            <div>
              <label className="cv-label" htmlFor="lecturerName">
                Lecturer <span className="font-normal text-faint">(optional)</span>
              </label>
              <input
                id="lecturerName"
                name="lecturerName"
                className="cv-input"
                placeholder="Who teaches this course?"
                maxLength={160}
                disabled={busy}
              />
            </div>

            <div>
              <label className="cv-label" htmlFor="description">
                Description <span className="font-normal text-faint">(optional)</span>
              </label>
              <textarea
                id="description"
                name="description"
                rows={3}
                className="cv-input resize-y leading-6"
                placeholder="A short overview for students and representatives."
                maxLength={2000}
                disabled={busy}
              />
            </div>
          </form>
        </Modal>
      ) : null}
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
  const [success, setSuccess] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  async function remove() {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiDelete(`/api/courses/${courseId}`, { force: true });
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not delete the course.');
      return;
    }

    setOpen(false);
    setSuccess('Course deleted.');
    router.refresh();
  }

  const warning =
    materialCount > 0
      ? `Delete "${courseName}" and its ${materialCount} material file${materialCount === 1 ? '' : 's'}?`
      : `Delete "${courseName}"?`;

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        className="cv-btn cv-btn-danger px-2 py-1 text-xs"
        disabled={busy}
        onClick={() => {
          setError(null);
          setSuccess(null);
          setOpen(true);
        }}
      >
        {busy ? 'Deleting…' : 'Delete'}
      </button>
      {error ? <span className="max-w-56 text-xs text-danger">{error}</span> : null}
      {success ? <span className="max-w-56 text-xs text-accent">{success}</span> : null}
      {open ? (
        <ConfirmDialog
          title="Delete this course?"
          description={warning}
          message={
            materialCount > 0
              ? 'Every stored file in this course is removed for everyone. This cannot be undone.'
              : 'The course and its settings will be permanently removed. This cannot be undone.'
          }
          confirmLabel="Delete course"
          busy={busy}
          error={error}
          onConfirm={() => void remove()}
          onClose={() => setOpen(false)}
        />
      ) : null}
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
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function toggle() {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiPatch(`/api/courses/${courseId}`, { archived: !archived });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? `Could not ${archived ? 'restore' : 'archive'} the course.`);
      return;
    }
    setSuccess(archived ? 'Course restored.' : 'Course archived.');
    router.refresh();
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
        disabled={busy}
        onClick={() => void toggle()}
      >
        {busy ? 'Working…' : archived ? 'Restore' : 'Archive'}
      </button>
      {error ? <span className="max-w-56 text-xs text-danger">{error}</span> : null}
      {success ? <span className="max-w-56 text-xs text-accent">{success}</span> : null}
    </div>
  );
}
