'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/modal';
import { apiDelete, apiPost } from '@/lib/client';

/** Approve, reject or delete a material. Administrators moderate; a course
 * representative can delete their own submission. */
export function ModerationActions({
  materialId,
  canApprove,
  canDelete,
}: {
  materialId: string;
  canApprove: boolean;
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
    const result = await apiPost(`/api/materials/${materialId}/approve`, {});
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not approve this submission.');
      return;
    }
    setSuccess('Material approved.');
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
    const result = await apiPost(`/api/materials/${materialId}/reject`, { feedback });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not reject this submission.');
      return;
    }
    setRejecting(false);
    setFeedback('');
    setSuccess('Material rejected and feedback saved.');
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiDelete(`/api/materials/${materialId}`);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not delete this material.');
      return;
    }
    setConfirmingDelete(false);
    setSuccess('Material deleted.');
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {canApprove ? (
          <button type="button" className="cv-btn cv-btn-primary" disabled={busy} onClick={approve}>
            Approve
          </button>
        ) : null}
        {canApprove ? (
          <button type="button" className="cv-btn cv-btn-secondary" disabled={busy} onClick={() => setRejecting((value) => !value)}>
            Reject
          </button>
        ) : null}
        {canDelete ? (
          <button
            type="button"
            className="cv-btn cv-btn-danger"
            disabled={busy}
            onClick={() => setConfirmingDelete(true)}
          >
            Delete
          </button>
        ) : null}
      </div>

      {rejecting ? (
        <div className="flex flex-col gap-2">
          <label className="cv-label text-xs" htmlFor={`feedback-${materialId}`}>
            Reason for rejection
          </label>
          <textarea
            id={`feedback-${materialId}`}
            rows={2}
            className="cv-input resize-y text-sm"
            value={feedback}
            onChange={(event) => setFeedback(event.target.value)}
            placeholder="e.g. These are last year's slides — please upload the 2024/2025 version."
          />
          <button
            type="button"
            className="cv-btn cv-btn-danger self-start px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={reject}
          >
            Confirm rejection
          </button>
        </div>
      ) : null}

      {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
      {success ? <p role="status" className="text-xs text-accent">{success}</p> : null}
      {confirmingDelete ? (
        <ConfirmDialog
          title="Delete this material?"
          description="The stored file will be removed as well."
          message="This cannot be undone. Students and representatives will lose access immediately."
          confirmLabel="Delete material"
          busy={busy}
          error={error}
          onConfirm={() => void remove()}
          onClose={() => setConfirmingDelete(false)}
        />
      ) : null}
    </div>
  );
}
