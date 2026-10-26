'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiDelete } from '@/lib/client';

export function DeleteProfileButton({
  profileId,
  label,
}: {
  profileId: string;
  label: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    const confirmed = window.confirm(
      `Delete the account for ${label}?\n\nTheir sign-in, bookmarks and downloads will be removed. The index number stays approved, so they can register again with a new password.`,
    );
    if (!confirmed) return;

    setBusy(true);
    setError(null);
    const result = await apiDelete(`/api/admin/profiles/${profileId}`);
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not delete the account.');
      return;
    }

    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        className="cv-btn cv-btn-danger px-2 py-1 text-xs"
        onClick={onClick}
        disabled={busy}
      >
        {busy ? 'Deleting…' : 'Delete'}
      </button>
      {error ? <span className="max-w-48 text-xs text-danger">{error}</span> : null}
    </div>
  );
}

export function DeleteApprovedStudentButton({
  approvedStudentId,
  indexNumber,
}: {
  approvedStudentId: string;
  indexNumber: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    const confirmed = window.confirm(
      `Remove index number ${indexNumber} from the approved list?\n\nIt will no longer be able to register. This cannot be undone from this page.`,
    );
    if (!confirmed) return;

    setBusy(true);
    setError(null);
    const result = await apiDelete(`/api/admin/approved-students/${approvedStudentId}`);
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not remove the index number.');
      return;
    }

    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        className="cv-btn cv-btn-danger px-2 py-1 text-xs"
        onClick={onClick}
        disabled={busy}
      >
        {busy ? 'Removing…' : 'Delete'}
      </button>
      {error ? <span className="max-w-48 text-xs text-danger">{error}</span> : null}
    </div>
  );
}
