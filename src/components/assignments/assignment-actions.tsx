'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiDelete, apiPatch } from '@/lib/client';

export function AssignmentActions({
  assignmentId,
  status,
  canDelete,
}: {
  assignmentId: string;
  status: 'draft' | 'published' | 'archived';
  canDelete: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function change(next: 'draft' | 'published' | 'archived') {
    if (next === 'archived' && !window.confirm('Archive this assignment? Students will no longer see it.')) {
      return;
    }
    setBusy(true);
    setError(null);
    const result = await apiPatch(`/api/assignments/${assignmentId}/status`, { status: next });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not update the assignment.');
      return;
    }
    router.refresh();
  }

  async function remove() {
    if (
      !window.confirm(
        'Delete this assignment and its attachments permanently? This cannot be undone.',
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    const result = await apiDelete(`/api/assignments/${assignmentId}`);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not delete the assignment.');
      return;
    }
    router.push('/assignments/manage');
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {status === 'draft' ? (
          <button
            type="button"
            className="cv-btn cv-btn-primary px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => change('published')}
          >
            Publish
          </button>
        ) : null}
        {status === 'published' ? (
          <button
            type="button"
            className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => change('draft')}
          >
            Unpublish
          </button>
        ) : null}
        {status === 'archived' ? (
          <button
            type="button"
            className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => change('draft')}
          >
            Restore to draft
          </button>
        ) : null}
        {status !== 'archived' ? (
          <button
            type="button"
            className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={() => change('archived')}
          >
            Archive
          </button>
        ) : null}
        {canDelete ? (
          <button
            type="button"
            className="cv-btn cv-btn-danger px-2.5 py-1 text-xs"
            disabled={busy}
            onClick={remove}
          >
            Delete
          </button>
        ) : null}
      </div>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
