'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiDelete, apiPost } from '@/lib/client';

interface StudentOption {
  id: string;
  indexNumber: string;
  displayName: string | null;
  role: string;
}

interface CourseOption {
  id: string;
  courseName: string;
  courseCode: string | null;
}

export function AssignRepresentativeForm({
  students,
  courses,
}: {
  students: StudentOption[];
  courses: CourseOption[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);

    const form = new FormData(event.currentTarget);
    const courseIds = form.getAll('courseIds').map(String).filter(Boolean);

    const result = await apiPost('/api/admin/representatives', {
      profileId: String(form.get('profileId') ?? ''),
      courseIds,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not appoint the representative.');
      return;
    }

    setMessage('The course representative has been appointed.');
    (event.target as HTMLFormElement).reset();
    router.refresh();
  }

  const eligible = students.filter(
    (student) => student.role === 'student' || student.role === 'course_rep',
  );

  return (
    <form onSubmit={onSubmit} className="cv-card p-5 sm:p-6">
      <div className="max-w-2xl">
        <h2 className="text-base font-semibold text-navy">Appoint a course representative</h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          Assign a student to one or more courses. Permissions take effect immediately, and revoking access is just as quick.
        </p>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <div className="space-y-4">
          {error ? <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
          {message ? <p className="rounded-xl bg-ok-soft px-3 py-2 text-sm text-ok">{message}</p> : null}
          <div>
            <label className="cv-label" htmlFor="profileId">Student</label>
            <select id="profileId" name="profileId" className="cv-input" required defaultValue="">
              <option value="" disabled>Choose a student…</option>
              {eligible.map((student) => (
                <option key={student.id} value={student.id}>
                  {student.displayName ?? 'Unnamed'} — {student.indexNumber}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="cv-btn cv-btn-primary w-full sm:w-auto" disabled={busy}>
            {busy ? 'Appointing…' : 'Appoint representative'}
          </button>
        </div>

        <fieldset>
          <legend className="cv-label">Courses</legend>
          <div className="max-h-72 space-y-1 overflow-y-auto rounded-2xl border border-line bg-surface-2/25 p-3">
            {courses.map((course) => (
              <label key={course.id} className="flex items-start gap-3 rounded-xl px-2 py-2 text-sm transition hover:bg-surface">
                <input type="checkbox" name="courseIds" value={course.id} className="mt-1" />
                <span>
                  <span className="block font-medium text-navy">{course.courseName}</span>
                  <span className="block text-xs text-faint">{course.courseCode ?? 'No course code'}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </form>
  );
}

export function RevokeAssignmentButton({ assignmentId }: { assignmentId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function revoke() {
    setBusy(true);
    const result = await apiDelete(`/api/admin/representatives/${assignmentId}`);
    setBusy(false);
    if (result.ok) router.refresh();
  }

  return (
    <button
      type="button"
      className="cv-btn cv-btn-danger px-2 py-1 text-xs"
      disabled={busy}
      onClick={revoke}
    >
      Revoke
    </button>
  );
}
