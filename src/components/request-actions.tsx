'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiPatch } from '@/lib/client';

/** Lets a representative or administrator move a request along. */
export function RequestActions({
  requestId,
  canReject,
}: {
  requestId: string;
  canReject: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function setStatus(status: string) {
    setBusy(true);
    setError(null);
    const result = await apiPatch(`/api/requests/${requestId}`, { status });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not update the request.');
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="cv-btn cv-btn-secondary" disabled={busy} onClick={() => setStatus('in_progress')}>
        Start
      </button>
      <button type="button" className="cv-btn cv-btn-primary" disabled={busy} onClick={() => setStatus('fulfilled')}>
        Mark fulfilled
      </button>
      {canReject ? (
        <button type="button" className="cv-btn cv-btn-danger" disabled={busy} onClick={() => setStatus('rejected')}>
          Reject
        </button>
      ) : null}
      {error ? <p className="w-full text-xs text-danger">{error}</p> : null}
    </div>
  );
}
