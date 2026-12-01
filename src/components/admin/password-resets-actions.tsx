'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiPost } from '@/lib/client';

/**
 * Issue, copy and revoke a one-time password reset link.
 *
 * The raw token only ever exists in this response, so the same component has to
 * stay mounted while the page refreshes. Rendering a separate component for the
 * "issued" state used to unmount this one and wipe the freshly issued link.
 */
export function ResetRequestActions({
  requestId,
  status,
}: {
  requestId: string;
  status: string;
}) {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function issue() {
    setBusy(true);
    setError(null);
    setToken(null);
    setCopied(false);

    const result = await apiPost(`/api/admin/password-resets/${requestId}`, { action: 'issue' });

    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not issue a reset link.');
      return;
    }

    const data = result.data as { token?: string } | undefined;
    setToken(data?.token ?? null);
    // Refresh keeps this component mounted, so the link above survives while
    // the card switches from "pending" to "issued".
    router.refresh();
  }

  async function revoke() {
    setBusy(true);
    setError(null);
    const result = await apiPost(`/api/admin/password-resets/${requestId}`, { action: 'revoke' });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not revoke the reset link.');
      return;
    }
    setToken(null);
    router.refresh();
  }

  function finish() {
    setToken(null);
    router.refresh();
  }

  if (token) {
    const link = `${window.location.origin}/reset-password?token=${encodeURIComponent(token)}`;
    return (
      <div className="w-full max-w-md rounded-lg border border-ok/20 bg-ok-soft p-3 text-left">
        <p className="text-xs font-semibold text-ok">One-time reset link</p>
        <p className="mt-1 break-all font-mono text-xs text-ink">{link}</p>
        <p className="mt-1 text-xs text-muted">
          Share this with the student now. It can be used once, expires in an hour, and will not be
          shown again after you leave this page.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
            onClick={async () => {
              if (!navigator.clipboard) return;
              try {
                await navigator.clipboard.writeText(link);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? 'Copied' : 'Copy link'}
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
            onClick={finish}
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      {status === 'pending' ? (
        <button type="button" className="cv-btn cv-btn-primary" disabled={busy} onClick={issue}>
          {busy ? 'Issuing…' : 'Issue reset link'}
        </button>
      ) : status === 'issued' ? (
        <>
          <button type="button" className="cv-btn cv-btn-secondary" disabled={busy} onClick={revoke}>
            {busy ? 'Revoking…' : 'Revoke link'}
          </button>
          <p className="max-w-56 text-right text-xs text-faint">
            Link issued. It is only shown once, at the moment it is created.
          </p>
        </>
      ) : status === 'used' ? (
        <p className="text-xs text-faint">This link has already been used.</p>
      ) : null}
      {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
    </div>
  );
}
