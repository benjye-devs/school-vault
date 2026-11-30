'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiPatch } from '@/lib/client';

export interface RegistrationCourseOption {
  id: string;
  courseName: string;
  courseCode: string | null;
  academicYear: string;
  semester: number;
}

/** Approve or reject a pending self-registration. */
export function RegistrationActions({
  profileId,
  status,
  courses,
  requireCourses,
  programme,
  level,
}: {
  profileId: string;
  status: 'pending' | 'approved' | 'rejected';
  courses: RegistrationCourseOption[];
  requireCourses: boolean;
  programme?: string | null;
  level?: string | null;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [choosingCourses, setChoosingCourses] = useState(false);
  const [reason, setReason] = useState('');
  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>([]);

  const groupedCourses = useMemo(() => {
    const groups = new Map<
      string,
      { academicYear: string; semester: number; courses: RegistrationCourseOption[] }
    >();
    for (const course of courses) {
      const key = `${course.academicYear}|${course.semester}`;
      const group = groups.get(key) ?? {
        academicYear: course.academicYear,
        semester: course.semester,
        courses: [],
      };
      group.courses.push(course);
      groups.set(key, group);
    }
    return [...groups.values()].sort(
      (a, b) => b.academicYear.localeCompare(a.academicYear) || a.semester - b.semester,
    );
  }, [courses]);

  function toggleCourse(courseId: string, checked: boolean): void {
    setSelectedCourseIds((current) =>
      checked ? [...new Set([...current, courseId])] : current.filter((id) => id !== courseId),
    );
  }

  async function decide(decision: 'approved' | 'rejected') {
    if (decision === 'approved' && requireCourses && selectedCourseIds.length === 0) {
      setError('Choose at least one course before approving this student.');
      setChoosingCourses(true);
      return;
    }

    setBusy(true);
    setError(null);
    const result = await apiPatch(`/api/admin/registrations/${profileId}`, {
      decision,
      reason: decision === 'rejected' ? reason.trim() : null,
      courseIds:
        decision === 'approved' && requireCourses ? selectedCourseIds : undefined,
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not save that decision.');
      return;
    }

    setRejecting(false);
    setChoosingCourses(false);
    setReason('');
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      {requireCourses ? (
        <div className="flex flex-col gap-1">
          <button
            type="button"
            className="cv-btn cv-btn-secondary self-start px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => setChoosingCourses((value) => !value)}
          >
            {choosingCourses ? 'Hide courses' : 'Choose courses'}
            {selectedCourseIds.length > 0 ? ` (${selectedCourseIds.length})` : ''}
          </button>
          <p className="text-xs text-faint">
            {programme ?? 'Programme not provided'} · {level ? `Level ${level}` : 'Level not provided'}
          </p>
          {choosingCourses ? (
            <div className="max-h-56 space-y-3 overflow-y-auto rounded-lg border border-line bg-surface-2 p-2">
              {groupedCourses.length === 0 ? (
                <p className="text-xs text-muted">No active courses are available to assign.</p>
              ) : (
                groupedCourses.map((group) => (
                  <div key={`${group.academicYear}-${group.semester}`}>
                    <p className="mb-1 text-xs font-medium text-muted">
                      {group.academicYear} · Semester {group.semester}
                    </p>
                    <div className="space-y-1">
                      {group.courses.map((course) => (
                        <label
                          key={course.id}
                          className="flex items-start gap-2 text-xs text-navy"
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={selectedCourseIds.includes(course.id)}
                            onChange={(event) => toggleCourse(course.id, event.target.checked)}
                          />
                          <span>
                            {course.courseName}
                            {course.courseCode ? (
                              <span className="ml-1 font-mono text-faint">{course.courseCode}</span>
                            ) : null}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {status !== 'approved' ? (
          <button
            type="button"
            className="cv-btn cv-btn-primary px-2.5 py-1 text-xs"
            disabled={busy || (requireCourses && selectedCourseIds.length === 0)}
            onClick={() => decide('approved')}
          >
            {status === 'rejected' ? 'Approve anyway' : 'Approve'}
          </button>
        ) : null}
        {status !== 'rejected' ? (
          <button
            type="button"
            className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => setRejecting((value) => !value)}
          >
            Reject
          </button>
        ) : null}
      </div>

      {rejecting ? (
        <div className="flex flex-col gap-2">
          <label className="cv-label text-xs" htmlFor={`reason-${profileId}`}>
            Reason for rejection (optional)
          </label>
          <textarea
            id={`reason-${profileId}`}
            rows={2}
            className="cv-input resize-y text-sm"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="e.g. The index number does not match our records."
          />
          <button
            type="button"
            className="cv-btn cv-btn-danger self-start px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => decide('rejected')}
          >
            Confirm rejection
          </button>
        </div>
      ) : null}

      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
