'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/modal';
import { apiDelete, apiPost } from '@/lib/client';

/**
 * Approve or reject a proposed timetable, or delete a stored version.
 * Administrators are the only role that reaches these actions.
 */
export function TimetableActions({
  timetableId,
  canReview,
  canDelete,
}: {
  timetableId: string;
  canReview: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [feedback, setFeedback] = useState('');

  async function approve() {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiPost(`/api/timetables/${timetableId}/approve`, {});
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not approve this timetable.');
      return;
    }
    setSuccess('Timetable approved and published.');
    router.refresh();
  }

  async function reject() {
    if (!feedback.trim()) {
      setError('Please give a reason so the uploader knows what to change.');
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiPost(`/api/timetables/${timetableId}/reject`, { feedback });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not reject this timetable.');
      return;
    }
    setRejecting(false);
    setFeedback('');
    setSuccess('Timetable rejected. The uploader can see your reason.');
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiDelete(`/api/timetables/${timetableId}`);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not delete this timetable.');
      return;
    }
    setConfirmingDelete(false);
    setSuccess('Timetable deleted.');
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {canReview ? (
          <>
            <button
              type="button"
              className="cv-btn cv-btn-primary px-2.5 py-1 text-xs"
              disabled={busy}
              onClick={() => void approve()}
            >
              Approve and publish
            </button>
            <button
              type="button"
              className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
              disabled={busy}
              onClick={() => setRejecting((value) => !value)}
            >
              Reject
            </button>
          </>
        ) : null}
        {canDelete ? (
          <button
            type="button"
            className="cv-btn cv-btn-danger px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => setConfirmingDelete(true)}
          >
            Delete
          </button>
        ) : null}
      </div>

      {rejecting ? (
        <div className="flex flex-col gap-2">
          <label className="cv-label text-xs" htmlFor={`timetable-feedback-${timetableId}`}>
            Reason for rejection
          </label>
          <textarea
            id={`timetable-feedback-${timetableId}`}
            rows={2}
            className="cv-input resize-y text-sm"
            value={feedback}
            onChange={(event) => setFeedback(event.target.value)}
            placeholder="e.g. Monday's venue has changed since this was made — please use the updated file."
          />
          <button
            type="button"
            className="cv-btn cv-btn-danger self-start px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => void reject()}
          >
            Confirm rejection
          </button>
        </div>
      ) : null}

      {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
      {success ? <p role="status" className="text-xs text-accent">{success}</p> : null}
      {confirmingDelete ? (
        <ConfirmDialog
          title="Delete this timetable?"
          description="The stored file will be removed as well."
          message="This cannot be undone. Students will no longer be able to open or download this version."
          confirmLabel="Delete timetable"
          busy={busy}
          error={error}
          onConfirm={() => void remove()}
          onClose={() => setConfirmingDelete(false)}
        />
      ) : null}
    </div>
  );
}
