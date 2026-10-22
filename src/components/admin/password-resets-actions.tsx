'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiPost } from '@/lib/client';

export function IssueResetTokenButton({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function issue() {
    setBusy(true);
    setError(null);
    setToken(null);

    const result = await apiPost(`/api/admin/password-resets/${requestId}`, { action: 'issue' });

    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not issue a reset link.');
      return;
    }

    const data = result.data as { token?: string } | undefined;
    setToken(data?.token ?? null);
    router.refresh();
  }

  if (token) {
    const link = `${window.location.origin}/reset-password?token=${encodeURIComponent(token)}`;
    return (
      <div className="rounded-lg border border-ok/20 bg-ok-soft p-3">
        <p className="text-xs font-semibold text-ok">One-time reset link</p>
        <p className="mt-1 break-all font-mono text-xs text-ink">{link}</p>
        <p className="mt-1 text-xs text-muted">
          Share this with the student. It can be used once and expires in an hour.
        </p>
        <button
          type="button"
          className="cv-btn cv-btn-secondary mt-2 px-2 py-1 text-xs"
          onClick={() => navigator.clipboard?.writeText(link)}
        >
          Copy link
        </button>
      </div>
    );
  }

  return (
    <div>
      <button
        type="button"
        className="cv-btn cv-btn-primary px-2 py-1 text-xs"
        disabled={busy}
        onClick={issue}
      >
        {busy ? 'Issuing…' : 'Issue reset link'}
      </button>
      {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
    </div>
  );
}

export function RevokeResetButton({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function revoke() {
    setBusy(true);
    await apiPost(`/api/admin/password-resets/${requestId}`, { action: 'revoke' });
    setBusy(false);
    router.refresh();
  }

  return (
    <button
      type="button"
      className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
      disabled={busy}
      onClick={revoke}
    >
      Revoke
    </button>
  );
}
