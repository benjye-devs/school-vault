'use client';

import { useCallback, useEffect, useState } from 'react';
import { Modal } from '@/components/modal';

interface Enrollment {
  id: string;
  studentId: string;
  studentName: string | null;
  indexNumber: string;
  enrolledOn: string;
}

interface Candidate {
  id: string;
  displayName: string | null;
  indexNumber: string;
}

export function CourseEnrollmentManager({
  courseId,
  courseName,
}: {
  courseId: string;
  courseName: string;
}) {
  const [open, setOpen] = useState(false);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [enrolledOn, setEnrolledOn] = useState(new Date().toISOString().slice(0, 10));
  const [selectedStudent, setSelectedStudent] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (candidateSearch = '') => {
    setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams({ courseId, q: candidateSearch });
      const response = await fetch(`/api/admin/attendance/enrollments?${query}`);
      const data = await response.json() as {
        ok?: boolean;
        error?: string;
        enrollments?: Enrollment[];
        candidates?: Candidate[];
      };
      if (!response.ok || !data.ok) {
        throw new Error(data.error ?? 'Could not load this course roster.');
      }
      setEnrollments(data.enrollments ?? []);
      setCandidates(data.candidates ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load this course roster.');
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    if (open) void load(submittedSearch);
  }, [open, load, submittedSearch]);

  async function addStudent() {
    if (!selectedStudent) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/attendance/enrollments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseId, studentId: selectedStudent, enrolledOn }),
      });
      const data = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) {
        throw new Error(data.error ?? 'Could not enroll this student.');
      }
      setSelectedStudent('');
      await load(submittedSearch);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not enroll this student.');
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(enrollment: Enrollment) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/attendance/enrollments/${enrollment.id}`, {
        method: 'DELETE',
      });
      const data = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) {
        throw new Error(data.error ?? 'Could not withdraw this student.');
      }
      await load(submittedSearch);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not withdraw this student.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
        onClick={() => setOpen(true)}
      >
        Manage roster
      </button>
      {open ? (
        <Modal
          title={`Course roster: ${courseName}`}
          description="Manage the students enrolled in this course. Attendance before their enrollment date is not counted."
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          <form
            className="space-y-3 rounded-lg border border-line p-3"
            onSubmit={(event) => {
              event.preventDefault();
              setSubmittedSearch(search);
            }}
          >
            <label className="cv-label text-xs" htmlFor={`enrollment-search-${courseId}`}>
              Find a student by name or index number
            </label>
            <div className="flex gap-2">
              <input
                id={`enrollment-search-${courseId}`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="cv-input min-w-0"
                placeholder="Type at least 2 characters"
              />
              <button type="submit" className="cv-btn cv-btn-secondary shrink-0" disabled={loading}>
                Search
              </button>
            </div>
            {candidates.length > 0 ? (
              <>
                <select
                  className="cv-input"
                  value={selectedStudent}
                  onChange={(event) => setSelectedStudent(event.target.value)}
                  aria-label="Select student to enroll"
                >
                  <option value="">Select a student</option>
                  {candidates.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.indexNumber} — {candidate.displayName ?? 'Unnamed student'}
                    </option>
                  ))}
                </select>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="min-w-40 flex-1">
                    <span className="cv-label text-xs">Enrollment date</span>
                    <input
                      type="date"
                      className="cv-input"
                      value={enrolledOn}
                      onChange={(event) => setEnrolledOn(event.target.value)}
                      required
                    />
                  </label>
                  <button
                    type="button"
                    className="cv-btn cv-btn-primary"
                    onClick={() => void addStudent()}
                    disabled={busy || !selectedStudent || !enrolledOn}
                  >
                    {busy ? 'Saving…' : 'Enroll student'}
                  </button>
                </div>
              </>
            ) : search.trim().length >= 2 && !loading ? (
              <p className="text-xs text-muted">No unassigned active students match that search.</p>
            ) : null}
          </form>

          <section aria-label="Current students" className="max-h-72 overflow-y-auto">
            <h3 className="mb-2 text-sm font-semibold text-navy">
              Enrolled students ({enrollments.length})
            </h3>
            {loading ? (
              <p className="text-sm text-muted">Loading roster…</p>
            ) : enrollments.length === 0 ? (
              <p className="text-sm text-muted">No students are enrolled in this course yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {enrollments.map((enrollment) => (
                  <li key={enrollment.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-navy">
                        {enrollment.studentName ?? 'Unnamed student'}
                      </p>
                      <p className="text-xs text-muted">
                        {enrollment.indexNumber} · enrolled {enrollment.enrolledOn}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="cv-btn cv-btn-danger px-2 py-1 text-xs"
                      onClick={() => void withdraw(enrollment)}
                      disabled={busy}
                    >
                      Withdraw
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </Modal>
      ) : null}
    </>
  );
}
