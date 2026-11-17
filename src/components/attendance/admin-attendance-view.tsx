'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Trash2, Calendar, BookOpen, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { AdminAttendanceOverview, AttendanceSession } from '@/lib/types';
import { announceAttendanceChange } from '@/lib/client';
import { EmptyState, Notice, StatusBadge } from '@/components/ui';
import { Modal } from '@/components/modal';

interface AdminAttendanceViewProps {
  overview: AdminAttendanceOverview;
}

export function AdminAttendanceView({ overview }: AdminAttendanceViewProps) {
  const router = useRouter();

  const [courseFilter, setCourseFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // Deletion modal
  const [sessionToDelete, setSessionToDelete] = useState<AttendanceSession | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; message: string } | null>(null);

  const filteredSessions = useMemo(() => {
    return overview.recentSessions.filter((s) => {
      if (courseFilter !== 'all' && s.courseId !== courseFilter) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      return true;
    });
  }, [overview.recentSessions, courseFilter, statusFilter]);

  async function handleDelete() {
    if (!sessionToDelete) return;
    setIsDeleting(true);
    setFeedback(null);

    try {
      const res = await fetch(`/api/attendance/sessions/${sessionToDelete.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete attendance session.');
      }

      setFeedback({
        tone: 'success',
        message: 'Attendance session deleted successfully.',
      });
      setSessionToDelete(null);
      announceAttendanceChange();
      router.refresh();
    } catch (err: any) {
      setFeedback({
        tone: 'danger',
        message: err.message || 'Could not delete session.',
      });
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <div className="space-y-8">
      {feedback ? (
        <Notice tone={feedback.tone}>
          <div className="flex items-center gap-2">
            {feedback.tone === 'success' ? (
              <CheckCircle2 size={16} className="text-ok shrink-0" />
            ) : (
              <AlertTriangle size={16} className="text-danger shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
        </Notice>
      ) : null}

      {/* Overview Stat Tiles */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="cv-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Total Sessions</p>
          <p className="mt-1 text-2xl font-bold text-navy">{overview.totalSessions}</p>
          <p className="mt-0.5 text-xs text-faint">Across all courses</p>
        </div>

        <div className="cv-card border-ok/30 bg-ok-soft/30 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-ok">Finalized</p>
          <p className="mt-1 text-2xl font-bold text-ok">{overview.finalizedSessions}</p>
          <p className="mt-0.5 text-xs text-faint">Completed sessions</p>
        </div>

        <div className="cv-card border-warn/30 bg-warn-soft/30 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-warn">Draft Sessions</p>
          <p className="mt-1 text-2xl font-bold text-warn">{overview.draftSessions}</p>
          <p className="mt-0.5 text-xs text-faint">In progress / pending</p>
        </div>

        <div className="cv-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Overall Attendance</p>
          <p className="mt-1 text-2xl font-bold text-navy">
            {overview.finalizedSessions > 0 ? `${overview.overallAttendanceRate}%` : '—'}
          </p>
          <p className="mt-0.5 text-xs text-faint">{overview.totalRecordsMarked} records marked</p>
        </div>
      </section>

      {/* Course Breakdown */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-navy">Attendance Breakdown by Course</h2>
        <div className="cv-card overflow-x-auto">
          <table className="cv-table w-full">
            <thead>
              <tr>
                <th>Course</th>
                <th className="text-center">Total Sessions</th>
                <th className="text-center">Finalized</th>
                <th className="text-center">Present Marks</th>
                <th className="text-right">Attendance Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {overview.courses.map((c) => (
                <tr key={c.courseId} className="hover:bg-surface-2/40 transition-colors">
                  <td>
                    <span className="font-medium text-navy">{c.courseName}</span>
                    {c.courseCode ? (
                      <span className="ml-1.5 font-mono text-xs text-muted">({c.courseCode})</span>
                    ) : null}
                  </td>
                  <td className="text-center text-xs font-medium">{c.sessionCount}</td>
                  <td className="text-center text-xs font-medium">{c.finalizedCount}</td>
                  <td className="text-center text-xs text-ok font-medium">{c.presentCount}</td>
                  <td className="text-right font-medium">
                    {c.finalizedCount > 0 ? (
                      <span
                        className={
                          c.attendancePercentage >= 75
                            ? 'text-ok'
                            : c.attendancePercentage >= 50
                              ? 'text-warn'
                              : 'text-danger'
                        }
                      >
                        {c.attendancePercentage}%
                      </span>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Sessions Management */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-navy">All Attendance Sessions</h2>

          <div className="flex flex-wrap items-center gap-2">
            {overview.courses.length > 1 ? (
              <select
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                className="cv-input py-1 text-xs"
              >
                <option value="all">All courses</option>
                {overview.courses.map((c) => (
                  <option key={c.courseId} value={c.courseId}>
                    {c.courseName}
                  </option>
                ))}
              </select>
            ) : null}

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="cv-input py-1 text-xs"
            >
              <option value="all">All statuses</option>
              <option value="draft">Draft</option>
              <option value="finalized">Finalized</option>
            </select>

            <Link href="/attendance/new" className="cv-btn cv-btn-primary text-xs">
              <Plus size={14} />
              New Session
            </Link>
          </div>
        </div>

        {filteredSessions.length === 0 ? (
          <EmptyState
            title="No sessions found"
            description="No attendance sessions match the current filters."
          />
        ) : (
          <div className="cv-card overflow-x-auto">
            <table className="cv-table w-full">
              <thead>
                <tr>
                  <th>Date & Time</th>
                  <th>Course</th>
                  <th>Topic</th>
                  <th className="text-center">Present / Total</th>
                  <th className="text-center">Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredSessions.map((session) => (
                  <tr key={session.id} className="hover:bg-surface-2/40 transition-colors">
                    <td className="whitespace-nowrap font-medium text-navy text-xs">
                      {session.sessionDate}
                      <span className="ml-1 text-faint font-normal">{session.startTime}</span>
                    </td>
                    <td>
                      <span className="font-medium text-navy">{session.courseName}</span>
                    </td>
                    <td className="text-xs text-muted">
                      {session.topic || <span className="text-faint italic">No topic</span>}
                    </td>
                    <td className="text-center text-xs">
                      <strong className="text-ok">{session.presentCount}</strong>
                      <span className="text-faint"> / {session.studentCount}</span>
                    </td>
                    <td className="text-center">
                      <StatusBadge status={session.status} />
                    </td>
                    <td className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Link
                          href={`/attendance/${session.id}`}
                          className="cv-btn cv-btn-secondary py-1 text-xs"
                        >
                          Manage
                        </Link>
                        <button
                          type="button"
                          onClick={() => setSessionToDelete(session)}
                          className="rounded-md p-1.5 text-danger hover:bg-danger-soft/40 transition-colors"
                          title="Delete attendance session"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Delete Confirmation Modal */}
      {sessionToDelete ? (
        <Modal
          title="Delete Attendance Session"
          onClose={() => setSessionToDelete(null)}
          description="Are you sure you want to permanently delete this attendance session and all its records? This action requires administrator authorization and cannot be undone."
          footer={
            <>
              <button
                type="button"
                className="cv-btn cv-btn-secondary"
                onClick={() => setSessionToDelete(null)}
                disabled={isDeleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="cv-btn border-danger bg-danger text-white hover:bg-danger/90"
                onClick={handleDelete}
                disabled={isDeleting}
              >
                {isDeleting ? 'Deleting...' : 'Permanently Delete'}
              </button>
            </>
          }
        >
          <div className="rounded-lg border border-danger/20 bg-danger-soft/20 p-3 text-xs space-y-1 text-muted">
            <p><strong>Course:</strong> {sessionToDelete.courseName}</p>
            <p><strong>Date:</strong> {sessionToDelete.sessionDate} at {sessionToDelete.startTime}</p>
            <p><strong>Topic:</strong> {sessionToDelete.topic || 'None'}</p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
