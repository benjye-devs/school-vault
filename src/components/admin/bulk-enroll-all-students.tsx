'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal } from '@/components/modal';
import { EmptyState } from '@/components/ui';

interface CourseOption {
  id: string;
  courseName: string;
  courseCode: string | null;
}

export function BulkEnrollAllStudentsButton({ courses }: { courses: CourseOption[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [enrolledOn, setEnrolledOn] = useState(new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  function toggle(courseId: string, checked: boolean) {
    setSelected((current) =>
      checked ? [...new Set([...current, courseId])] : current.filter((id) => id !== courseId),
    );
  }

  async function enrollAll() {
    if (selected.length === 0) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await fetch('/api/admin/attendance/enrollments/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseIds: selected, enrolledOn }),
      });
      const data = await response.json() as {
        ok?: boolean;
        error?: string;
        enrolled?: number;
        skipped?: number;
        failed?: number;
        errors?: string[];
      };
      if (!response.ok || !data.ok) {
        throw new Error(data.error ?? 'Could not enroll students.');
      }
      setResult(`Enrolled ${data.enrolled ?? 0} student-course records. ${data.skipped ?? 0} already existed or overlapped. ${data.failed ?? 0} failed.`);
      if ((data.failed ?? 0) > 0 && (data.errors?.length ?? 0) > 0) {
        setError(data.errors?.join(' ') ?? null);
      }
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not enroll students.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="cv-btn cv-btn-primary" onClick={() => setOpen(true)}>
        Enroll all students
      </button>
      {open ? (
        <Modal
          title="Enroll all approved students"
          description="Select one or more courses. Every active, approved student will be enrolled where they are not already enrolled."
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          {result ? <p role="status" className="text-sm text-accent">{result}</p> : null}

          {courses.length === 0 ? (
            <EmptyState title="No courses available" description="Create a course before enrolling students." />
          ) : (
            <div className="space-y-3">
              <div className="max-h-60 space-y-2 overflow-y-auto rounded-xl border border-line p-3">
                {courses.map((course) => (
                  <label key={course.id} className="flex items-start gap-2 text-sm text-navy">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={selected.includes(course.id)}
                      onChange={(event) => toggle(course.id, event.target.checked)}
                    />
                    <span>
                      {course.courseName}
                      {course.courseCode ? <span className="ml-1 font-mono text-xs text-faint">{course.courseCode}</span> : null}
                    </span>
                  </label>
                ))}
              </div>

              <label className="block">
                <span className="cv-label text-xs">Enrollment date</span>
                <input
                  type="date"
                  className="cv-input"
                  value={enrolledOn}
                  onChange={(event) => setEnrolledOn(event.target.value)}
                />
              </label>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="cv-btn cv-btn-primary"
                  disabled={busy || selected.length === 0}
                  onClick={() => void enrollAll()}
                >
                  {busy ? 'Enrolling…' : 'Enroll all students'}
                </button>
                <button type="button" className="cv-btn cv-btn-secondary" disabled={busy} onClick={() => setOpen(false)}>
                  Close
                </button>
              </div>
            </div>
          )}
        </Modal>
      ) : null}
    </>
  );
}