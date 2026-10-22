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
    <form onSubmit={onSubmit} className="cv-card p-4">
      <h2 className="text-sm font-semibold">Appoint a course representative</h2>
      <p className="mt-1 text-xs text-muted">
        A representative may only upload into the courses assigned here. Revoking an assignment
        takes effect immediately.
      </p>

      <div className="mt-3 space-y-3">
        {error ? <p className="text-xs text-danger">{error}</p> : null}
        {message ? <p className="text-xs text-ok">{message}</p> : null}

        <div>
          <label className="cv-label text-xs" htmlFor="profileId">
            Student
          </label>
          <select id="profileId" name="profileId" className="cv-input" required defaultValue="">
            <option value="" disabled>
              Choose a student…
            </option>
            {eligible.map((student) => (
              <option key={student.id} value={student.id}>
                {student.displayName ?? 'Unnamed'} — {student.indexNumber}
              </option>
            ))}
          </select>
        </div>

        <fieldset>
          <legend className="cv-label text-xs">Courses</legend>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
            {courses.map((course) => (
              <label
                key={course.id}
                className="flex items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-surface"
              >
                <input type="checkbox" name="courseIds" value={course.id} />
                <span>
                  {course.courseCode ? `${course.courseCode} — ` : ''}
                  {course.courseName}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <button type="submit" className="cv-btn cv-btn-primary" disabled={busy}>
          {busy ? 'Appointing…' : 'Appoint representative'}
        </button>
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
