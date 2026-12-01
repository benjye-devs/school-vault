'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiPost } from '@/lib/client';

interface CourseOption {
  id: string;
  courseName: string;
  courseCode: string | null;
  academicYear: string;
  semester: number;
}

export function RequestForm({ courses }: { courses: CourseOption[] }) {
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
    const semester = String(form.get('semester') ?? '');
    const result = await apiPost('/api/requests', {
      kind: String(form.get('kind') ?? 'missing_material'),
      title: String(form.get('title') ?? ''),
      courseId: String(form.get('courseId') ?? '') || null,
      academicYear: String(form.get('academicYear') ?? '') || null,
      semester: semester ? Number.parseInt(semester, 10) : null,
      notes: String(form.get('notes') ?? '') || null,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not send your request.');
      return;
    }

    setMessage('Thank you. Your request has been sent to the course representative.');
    (event.target as HTMLFormElement).reset();
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="cv-card p-5 sm:p-6">
      <h2 className="text-sm font-semibold">Ask for material</h2>
      <p className="mt-1 text-sm text-muted">
        This sends a request to the course representative. It does not upload anything and does not
        give you upload rights.
      </p>

      <div className="mt-4 space-y-4">
        {error ? (
          <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        {message ? (
          <p role="status" className="rounded-lg border border-ok/20 bg-ok-soft px-3 py-2 text-sm text-ok">
            {message}
          </p>
        ) : null}

        <div>
          <label className="cv-label" htmlFor="kind">
            What do you need?
          </label>
          <select id="kind" name="kind" className="cv-input" defaultValue="missing_material">
            <option value="missing_material">Material that is missing</option>
            <option value="report">A file that is wrong or outdated</option>
            <option value="removal_request">Removal of a file</option>
          </select>
        </div>

        <div>
          <label className="cv-label" htmlFor="courseId">
            Course
          </label>
          <select id="courseId" name="courseId" className="cv-input" defaultValue="">
            <option value="">Not sure / general</option>
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.courseCode ? `${course.courseCode} — ` : ''}
                {course.courseName}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="cv-label" htmlFor="academicYear">
              Academic year
            </label>
            <input
              id="academicYear"
              name="academicYear"
              className="cv-input"
              placeholder="2024/2025"
              maxLength={20}
            />
          </div>
          <div>
            <label className="cv-label" htmlFor="semester">
              Semester
            </label>
            <select id="semester" name="semester" className="cv-input" defaultValue="">
              <option value="">Not sure</option>
              <option value="1">Semester 1</option>
              <option value="2">Semester 2</option>
              <option value="3">Semester 3</option>
            </select>
          </div>
        </div>

        <div>
          <label className="cv-label" htmlFor="title">
            What is missing?
          </label>
          <input
            id="title"
            name="title"
            className="cv-input"
            placeholder="e.g. Week 5 slides on normalisation"
            maxLength={300}
            required
          />
        </div>

        <div>
          <label className="cv-label" htmlFor="notes">
            Anything else? <span className="font-normal text-faint">(optional)</span>
          </label>
          <textarea
            id="notes"
            name="notes"
            rows={3}
            className="cv-input resize-y"
            maxLength={2000}
          />
        </div>

        <button type="submit" className="cv-btn cv-btn-primary" disabled={busy}>
          {busy ? 'Sending…' : 'Send request'}
        </button>
      </div>
    </form>
  );
}
