'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, CheckCircle2, Clock, Search, XCircle, AlertTriangle, HelpCircle, Save, Lock } from 'lucide-react';
import type { AttendanceRecordStatus, AttendanceSessionWithRecords } from '@/lib/types';
import { announceAttendanceChange } from '@/lib/client';
import { Modal } from '@/components/modal';
import { Notice } from '@/components/ui';

interface MarkingBoardProps {
  session: AttendanceSessionWithRecords;
  canEdit: boolean;
  isAdmin?: boolean;
}

export function MarkingBoard({ session, canEdit, isAdmin }: MarkingBoardProps) {
  const router = useRouter();

  // Local record status map: studentId -> status
  const [statuses, setStatuses] = useState<Record<string, AttendanceRecordStatus>>(() => {
    const init: Record<string, AttendanceRecordStatus> = {};
    for (const rec of session.records) {
      init[rec.studentId] = rec.status;
    }
    return init;
  });

  const [sessionStatus, setSessionStatus] = useState(session.status);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AttendanceRecordStatus>('all');

  // Modals & UI states
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [finalizeModalOpen, setFinalizeModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; message: string } | null>(null);
  const [correctionReason, setCorrectionReason] = useState('');

  const hasCorrections = useMemo(
    () => session.records.some((record) =>
      record.status !== 'pending'
      && statuses[record.studentId] !== undefined
      && statuses[record.studentId] !== record.status,
    ),
    [session.records, statuses],
  );

  // Derived counts
  const counts = useMemo(() => {
    let present = 0;
    let absent = 0;
    let late = 0;
    let pending = 0;

    for (const rec of session.records) {
      const s = statuses[rec.studentId] || rec.status;
      if (s === 'present') present++;
      else if (s === 'absent') absent++;
      else if (s === 'late') late++;
      else pending++;
    }

    return { total: session.records.length, present, absent, late, pending };
  }, [session.records, statuses]);

  // Filtered student records
  const filteredRecords = useMemo(() => {
    return session.records.filter((rec) => {
      const currentStatus = statuses[rec.studentId] || rec.status;
      if (statusFilter !== 'all' && currentStatus !== statusFilter) {
        return false;
      }
      if (search.trim()) {
        const query = search.trim().toLowerCase();
        const nameMatch = (rec.studentName ?? '').toLowerCase().includes(query);
        const indexMatch = rec.indexNumber.toLowerCase().includes(query);
        if (!nameMatch && !indexMatch) return false;
      }
      return true;
    });
  }, [session.records, statuses, statusFilter, search]);

  // Change individual student status
  function handleStatusChange(studentId: string, newStatus: AttendanceRecordStatus) {
    if (!canEdit) return;
    setStatuses((prev) => ({
      ...prev,
      [studentId]: newStatus,
    }));
    setFeedback(null);
  }

  // Bulk actions
  function handleMarkAll(targetStatus: AttendanceRecordStatus) {
    if (!canEdit) return;
    setStatuses((prev) => {
      const updated = { ...prev };
      for (const rec of session.records) {
        updated[rec.studentId] = targetStatus;
      }
      return updated;
    });
    setFeedback(null);
  }

  // Save changes to API
  async function persistChanges(finalize = false) {
    setIsSaving(true);
    setFeedback(null);

    const payload = session.records.map((r) => ({
      studentId: r.studentId,
      status: statuses[r.studentId] || r.status,
    }));

    try {
      const res = await fetch(`/api/attendance/sessions/${session.id}/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          records: payload,
          finalize,
          reason: correctionReason.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save attendance records.');
      }

      if (finalize) {
        setStatuses((prev) => {
          const next = { ...prev };
          for (const r of session.records) {
            if ((next[r.studentId] || r.status) === 'pending') {
              next[r.studentId] = 'absent';
            }
          }
          return next;
        });
        setSessionStatus('finalized');
      }

      const summary = data.summary as
        | {
            presentCount?: number;
            lateCount?: number;
            absentCount?: number;
            autoAbsentCount?: number;
          }
        | undefined;
      const finalizeMessage = summary
        ? `Attendance finalized: ${summary.presentCount ?? 0} Present, ${summary.lateCount ?? 0} Late, ${summary.absentCount ?? 0} Absent${
            summary.autoAbsentCount && summary.autoAbsentCount > 0
              ? ` (${summary.autoAbsentCount} automatically marked Absent)`
              : ''
          }.`
        : 'Attendance finalized and saved successfully.';

      setFeedback({
        tone: 'success',
        message: finalize
          ? finalizeMessage
          : 'Attendance records saved successfully.',
      });
      setSaveModalOpen(false);
      setFinalizeModalOpen(false);
      announceAttendanceChange();
      router.refresh();
    } catch (err: any) {
      setFeedback({
        tone: 'danger',
        message: err.message || 'Network error: could not save attendance. Please try again.',
      });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Alert feedback */}
      {feedback ? (
        <Notice tone={feedback.tone}>
          <div className="flex items-center gap-2">
            {feedback.tone === 'success' ? (
              <CheckCircle2 size={16} className="shrink-0 text-ok" />
            ) : (
              <AlertTriangle size={16} className="shrink-0 text-danger" />
            )}
            <span>{feedback.message}</span>
          </div>
        </Notice>
      ) : null}

      {/* Summary Counter Tiles */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="cv-card p-3 text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Total</p>
          <p className="mt-1 text-2xl font-bold text-navy">{counts.total}</p>
        </div>
        <div className="cv-card border-ok/30 bg-ok-soft/30 p-3 text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-ok">Present</p>
          <p className="mt-1 text-2xl font-bold text-ok">{counts.present}</p>
        </div>
        <div className="cv-card border-danger/30 bg-danger-soft/30 p-3 text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-danger">Absent</p>
          <p className="mt-1 text-2xl font-bold text-danger">{counts.absent}</p>
        </div>
        <div className="cv-card border-warn/30 bg-warn-soft/30 p-3 text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-warn">Late</p>
          <p className="mt-1 text-2xl font-bold text-warn">{counts.late}</p>
        </div>
        <div className="cv-card p-3 text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-faint">Pending</p>
          <p className="mt-1 text-2xl font-bold text-muted">{counts.pending}</p>
        </div>
      </section>

      {/* Bulk actions and search bar */}
      <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {canEdit ? (
            <>
              <button
                type="button"
                onClick={() => handleMarkAll('present')}
                className="cv-btn cv-btn-secondary text-xs"
                title="Mark all registered students present"
              >
                <Check size={14} className="text-ok" />
                Mark all Present
              </button>
              <button
                type="button"
                onClick={() => handleMarkAll('absent')}
                className="cv-btn cv-btn-secondary text-xs"
                title="Mark all registered students absent"
              >
                <XCircle size={14} className="text-danger" />
                Mark all Absent
              </button>
            </>
          ) : null}
        </div>

        {/* Search */}
        <div className="relative min-w-[220px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or index..."
            className="cv-input pl-9 text-xs"
          />
        </div>
      </div>

      {/* Filter tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line pb-2">
        <span className="mr-2 text-xs font-medium text-muted">Filter:</span>
        {(['all', 'present', 'absent', 'late', 'pending'] as const).map((key) => {
          const isActive = statusFilter === key;
          const label = key.charAt(0).toUpperCase() + key.slice(1);
          return (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-navy text-white'
                  : 'bg-surface-2 text-muted hover:bg-line hover:text-navy'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Students Roster Table */}
      <div className="cv-card overflow-hidden">
        {filteredRecords.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted">
            No students found matching your criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="cv-table w-full">
              <thead>
                <tr>
                  <th className="w-12 text-center">#</th>
                  <th>Student Name</th>
                  <th>Index Number</th>
                  <th>GPS Check</th>
                  <th className="text-right">Attendance Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredRecords.map((rec, index) => {
                  const currentStatus = statuses[rec.studentId] || rec.status;
                  return (
                    <tr key={rec.id} className="hover:bg-surface-2/50 transition-colors">
                      <td className="text-center text-xs text-faint">{index + 1}</td>
                      <td>
                        <span className="font-medium text-navy">
                          {rec.studentName || 'Student'}
                        </span>
                      </td>
                      <td className="font-mono text-xs text-muted" data-label="Index Number">
                        {rec.indexNumber}
                      </td>
                      <td data-label="GPS Check">
                        {rec.verificationStatus === 'verified' ? (
                          <span className="text-xs font-medium text-ok">
                            Verified
                            {rec.distanceFromSessionMeters !== null
                              ? ` · ${rec.distanceFromSessionMeters.toFixed(0)}m`
                              : ''}
                          </span>
                        ) : rec.verificationStatus === 'flagged' ? (
                          <span className="text-xs font-medium text-warn">
                            Review
                            {rec.distanceFromSessionMeters !== null
                              ? ` · ${rec.distanceFromSessionMeters.toFixed(0)}m`
                              : ''}
                          </span>
                        ) : (
                          <span className="text-xs text-faint">Not GPS</span>
                        )}
                      </td>
                      <td className="text-right" data-label="Attendance Status">
                        {canEdit ? (
                          <div className="inline-flex rounded-lg border border-line p-0.5 shadow-xs">
                            {/* Present button */}
                            <button
                              type="button"
                              onClick={() => handleStatusChange(rec.studentId, 'present')}
                              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-all ${
                                currentStatus === 'present'
                                  ? 'bg-ok text-white shadow-xs'
                                  : 'text-muted hover:text-ok'
                              }`}
                            >
                              <Check size={12} />
                              Present
                            </button>

                            {/* Late button */}
                            <button
                              type="button"
                              onClick={() => handleStatusChange(rec.studentId, 'late')}
                              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-all ${
                                currentStatus === 'late'
                                  ? 'bg-warn text-white shadow-xs'
                                  : 'text-muted hover:text-warn'
                              }`}
                            >
                              <Clock size={12} />
                              Late
                            </button>

                            {/* Absent button */}
                            <button
                              type="button"
                              onClick={() => handleStatusChange(rec.studentId, 'absent')}
                              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-all ${
                                currentStatus === 'absent'
                                  ? 'bg-danger text-white shadow-xs'
                                  : 'text-muted hover:text-danger'
                              }`}
                            >
                              <XCircle size={12} />
                              Absent
                            </button>

                            {/* Pending button */}
                            <button
                              type="button"
                              onClick={() => handleStatusChange(rec.studentId, 'pending')}
                              className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition-all ${
                                currentStatus === 'pending'
                                  ? 'bg-surface-2 text-navy shadow-xs'
                                  : 'text-faint hover:text-muted'
                              }`}
                            >
                              <HelpCircle size={12} />
                              Pending
                            </button>
                          </div>
                        ) : (
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                              currentStatus === 'present'
                                ? 'bg-ok-soft text-ok'
                                : currentStatus === 'late'
                                  ? 'bg-warn-soft text-warn'
                                  : currentStatus === 'absent'
                                    ? 'bg-danger-soft text-danger'
                                    : 'bg-surface-2 text-muted'
                            }`}
                          >
                            {currentStatus.charAt(0).toUpperCase() + currentStatus.slice(1)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bottom Sticky Action Bar for Editors */}
      {canEdit ? (
        <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4 shadow-lg backdrop-blur-md">
          <div className="text-xs text-muted">
            <span>
              Marked: <strong className="text-navy">{counts.present + counts.absent + counts.late}</strong> of {counts.total} students.
            </span>
            {counts.pending > 0 ? (
              <span className="ml-2 text-faint">({counts.pending} remain pending)</span>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setSaveModalOpen(true)}
              className="cv-btn cv-btn-secondary"
            >
              <Save size={15} />
              Save Attendance
            </button>

            {sessionStatus !== 'finalized' ? (
              <button
                type="button"
                disabled={isSaving}
                title="Finalize this session"
                onClick={() => setFinalizeModalOpen(true)}
                className="cv-btn cv-btn-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Lock size={15} />
                Finalize Session
              </button>
            ) : (
              <button
                type="button"
                disabled
                title="Session is already finalized"
                className="cv-btn cv-btn-secondary cursor-not-allowed opacity-60"
              >
                <Lock size={15} />
                Finalized
              </button>
            )}
          </div>
        </div>
      ) : null}

      {/* Confirmation Modal: Save Attendance */}
      {saveModalOpen ? (
        <Modal
          title="Save Attendance Changes"
          onClose={() => setSaveModalOpen(false)}
          description="Are you sure you want to save these attendance records to the database?"
          footer={
            <>
              <button
                type="button"
                className="cv-btn cv-btn-secondary"
                onClick={() => setSaveModalOpen(false)}
                disabled={isSaving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="cv-btn cv-btn-primary"
                onClick={() => persistChanges(false)}
                disabled={isSaving || (hasCorrections && !isAdmin && !correctionReason.trim())}
              >
                {isSaving ? 'Saving...' : 'Confirm & Save'}
              </button>
            </>
          }
        >
          <div className="rounded-lg bg-surface-2 p-3 text-xs space-y-1 text-muted">
            <p><strong>Present:</strong> {counts.present}</p>
            <p><strong>Absent:</strong> {counts.absent}</p>
            <p><strong>Late:</strong> {counts.late}</p>
            <p><strong>Pending:</strong> {counts.pending}</p>
          </div>
          <p className="text-xs text-faint">
            Students who remain unmarked or pending will automatically be marked Absent when the session is finalized.
          </p>
          {hasCorrections && !isAdmin ? (
            <label className="block space-y-1 text-xs font-medium text-muted">
              Reason for correcting existing attendance records
              <textarea
                className="cv-input min-h-20"
                value={correctionReason}
                onChange={(event) => setCorrectionReason(event.target.value)}
                maxLength={500}
                required
              />
            </label>
          ) : null}
        </Modal>
      ) : null}

      {/* Confirmation Modal: Finalize Session */}
      {finalizeModalOpen ? (
        <Modal
          title="Finalize Attendance Session"
          onClose={() => setFinalizeModalOpen(false)}
          description="Finalizing this session marks it as officially conducted."
          footer={
            <>
              <button
                type="button"
                className="cv-btn cv-btn-secondary"
                onClick={() => setFinalizeModalOpen(false)}
                disabled={isSaving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="cv-btn cv-btn-primary"
                onClick={() => persistChanges(true)}
                disabled={
                  isSaving ||
                  (hasCorrections && !isAdmin && !correctionReason.trim())
                }
              >
                {isSaving ? 'Finalizing...' : 'Confirm & Finalize'}
              </button>
            </>
          }
        >
          <div className="rounded-lg border border-warn/30 bg-warn-soft/20 p-3 text-xs space-y-2 text-muted">
            <p className="font-semibold text-warn">Finalization Summary:</p>
            <p>• Enrolled students: {counts.total}</p>
            <p>• Marked Present: {counts.present}</p>
            <p>• Marked Late: {counts.late}</p>
            <p>• Will be marked Absent: {counts.absent + counts.pending}</p>
            {counts.pending > 0 ? (
              <p className="font-medium text-ink">
                • {counts.pending} unmarked student{counts.pending === 1 ? '' : 's'} will automatically be marked Absent.
              </p>
            ) : null}
          </div>
          <p className="text-xs text-muted">
            You will still be able to correct any individual mistakes after finalization if needed.
          </p>
          {hasCorrections && !isAdmin ? (
            <label className="block space-y-1 text-xs font-medium text-muted">
              Reason for correcting existing attendance records
              <textarea
                className="cv-input min-h-20"
                value={correctionReason}
                onChange={(event) => setCorrectionReason(event.target.value)}
                maxLength={500}
                required
              />
            </label>
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}
