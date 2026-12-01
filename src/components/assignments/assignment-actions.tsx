'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiDelete, apiPatch } from '@/lib/client';
import { ConfirmDialog } from '@/components/modal';

type Status = 'draft' | 'published' | 'archived';
type PendingAction = { kind: 'archive' | 'delete' } | null;

export function AssignmentActions({
  assignmentId,
  status,
  canDelete,
}: {
  assignmentId: string;
  status: Status;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingAction>(null);

  async function change(next: Status) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiPatch(`/api/assignments/${assignmentId}/status`, { status: next });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not update the assignment.');
      return;
    }
    setSuccess(
      next === 'published'
        ? 'Assignment published.'
        : next === 'draft'
          ? 'Assignment moved back to drafts.'
          : 'Assignment archived.',
    );
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiDelete(`/api/assignments/${assignmentId}`);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not delete the assignment.');
      return;
    }
    router.push('/assignments/manage');
    router.refresh();
  }

  function confirmPending() {
    const action = pending;
    setPending(null);
    if (!action) return;
    if (action.kind === 'archive') void change('archived');
    if (action.kind === 'delete') void remove();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {status === 'draft' ? (
          <button
            type="button"
            className="cv-btn cv-btn-primary px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => void change('published')}
          >
            Publish
          </button>
        ) : null}
        {status === 'published' ? (
          <button
            type="button"
            className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => void change('draft')}
          >
            Unpublish
          </button>
        ) : null}
        {status === 'archived' ? (
          <button
            type="button"
            className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => void change('draft')}
          >
            Restore to draft
          </button>
        ) : null}
        {status !== 'archived' ? (
          <button
            type="button"
            className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => setPending({ kind: 'archive' })}
          >
            Archive
          </button>
        ) : null}
        {canDelete ? (
          <button
            type="button"
            className="cv-btn cv-btn-danger px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => setPending({ kind: 'delete' })}
          >
            Delete
          </button>
        ) : null}
      </div>
      {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
      {success ? <p role="status" className="text-xs text-accent">{success}</p> : null}

      {pending?.kind === 'archive' ? (
        <ConfirmDialog
          title="Archive this assignment?"
          description="Students will no longer see it. You can restore it to drafts later."
          message="The assignment stays in your archive with its instructions and attachments."
          confirmLabel="Archive assignment"
          busy={busy}
          onConfirm={confirmPending}
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === 'delete' ? (
        <ConfirmDialog
          title="Delete this assignment?"
          description="This cannot be undone."
          message="The assignment and every attached reference file will be permanently removed."
          confirmLabel="Delete permanently"
          busy={busy}
          onConfirm={confirmPending}
          onClose={() => setPending(null)}
        />
      ) : null}
    </div>
  );
}
