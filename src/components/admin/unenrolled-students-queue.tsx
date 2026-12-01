'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { UnenrolledStudent } from '@/server/services/admin';
import { EmptyState } from '@/components/ui';
import { Modal } from '@/components/modal';

interface CourseOption {
  id: string;
  courseName: string;
  courseCode: string | null;
}

export function UnenrolledStudentsQueue({
  students,
  courses,
}: {
  students: UnenrolledStudent[];
  courses: CourseOption[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [queue, setQueue] = useState(students);
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [enrolledOn, setEnrolledOn] = useState(new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedStudent = queue.find((student) => student.id === selectedStudentId) ?? null;

  async function enroll() {
    if (!selectedStudentId || !selectedCourseId) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/attendance/enrollments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courseId: selectedCourseId,
          studentId: selectedStudentId,
          enrolledOn,
        }),
      });
      const data = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) {
        throw new Error(data.error ?? 'Could not enroll this student.');
      }
      setQueue((current) => current.filter((student) => student.id !== selectedStudentId));
      setSelectedStudentId('');
      setSelectedCourseId('');
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not enroll this student.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="cv-btn cv-btn-secondary" onClick={() => setOpen(true)}>
        Unenrolled students ({queue.length})
      </button>
      {open ? (
        <Modal
          title="Students without courses"
          description="These approved students have no active course enrollment. Enroll them before attendance and materials are relevant."
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          {queue.length === 0 ? (
            <EmptyState
              title="Every student is enrolled"
              description="All approved active students currently have at least one course."
            />
          ) : (
            <div className="space-y-4">
              <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-2/40 p-3">
                <label className="cv-label text-xs" htmlFor="unenrolled-student">
                  Student
                </label>
                <select
                  id="unenrolled-student"
                  className="cv-input"
                  value={selectedStudentId}
                  onChange={(event) => setSelectedStudentId(event.target.value)}
                >
                  <option value="">Select a student</option>
                  {queue.map((student) => (
                    <option key={student.id} value={student.id}>
                      {student.indexNumber} — {student.displayName ?? 'Unnamed student'}
                    </option>
                  ))}
                </select>

                <label className="cv-label text-xs" htmlFor="unenrolled-course">
                  Course
                </label>
                <select
                  id="unenrolled-course"
                  className="cv-input"
                  value={selectedCourseId}
                  onChange={(event) => setSelectedCourseId(event.target.value)}
                >
                  <option value="">Select a course</option>
                  {courses.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.courseName}
                      {course.courseCode ? ` (${course.courseCode})` : ''}
                    </option>
                  ))}
                </select>

                <label className="cv-label text-xs" htmlFor="unenrolled-date">
                  Enrollment date
                </label>
                <input
                  id="unenrolled-date"
                  type="date"
                  className="cv-input"
                  value={enrolledOn}
                  onChange={(event) => setEnrolledOn(event.target.value)}
                />

                <button
                  type="button"
                  className="cv-btn cv-btn-primary self-start"
                  disabled={busy || !selectedStudentId || !selectedCourseId || !enrolledOn}
                  onClick={() => void enroll()}
                >
                  {busy ? 'Enrolling…' : 'Enroll student'}
                </button>
                {selectedStudent ? (
                  <p className="text-xs text-faint">
                    {selectedStudent.programme ?? 'Programme not provided'} · {selectedStudent.level ? `Level ${selectedStudent.level}` : 'Level not provided'}
                  </p>
                ) : null}
              </div>

              <ul className="divide-y divide-line">
                {queue.map((student) => (
                  <li key={student.id} className="py-2">
                    <p className="text-sm font-medium text-navy">{student.displayName ?? 'Unnamed student'}</p>
                    <p className="text-xs text-muted">
                      {student.indexNumber} · {student.programme ?? 'No programme'} · {student.level ? `Level ${student.level}` : 'No level'}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Modal>
      ) : null}
    </>
  );
}