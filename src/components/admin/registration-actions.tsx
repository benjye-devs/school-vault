'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiPatch } from '@/lib/client';

/** Approve or reject a pending self-registration. */
export function RegistrationActions({
  profileId,
  status,
}: {
  profileId: string;
  status: 'pending' | 'approved' | 'rejected';
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');

  async function decide(decision: 'approved' | 'rejected') {
    setBusy(true);
    setError(null);
    const result = await apiPatch(`/api/admin/registrations/${profileId}`, {
      decision,
      reason: decision === 'rejected' ? reason.trim() : null,
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not save that decision.');
      return;
    }

    setRejecting(false);
    setReason('');
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {status !== 'approved' ? (
          <button
            type="button"
            className="cv-btn cv-btn-primary px-2.5 py-1 text-xs"
            disabled={busy}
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
