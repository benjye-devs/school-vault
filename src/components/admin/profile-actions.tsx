'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog, PromptDialog } from '@/components/modal';
import { apiDelete, apiPatch } from '@/lib/client';

/**
 * Rename an account's index number.
 *
 * An administrator can use this on their own row to move the admin sign-in to
 * a dedicated index number, which frees their real student index for a
 * separate student account.
 */
export function ChangeIndexNumberButton({
  profileId,
  indexNumber,
  isSelf,
}: {
  profileId: string;
  indexNumber: string;
  isSelf?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  async function save(nextValue: string) {
    const trimmed = nextValue.trim().toUpperCase();
    if (!trimmed || trimmed === indexNumber) {
      setOpen(false);
      return;
    }

    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiPatch(`/api/admin/profiles/${profileId}`, {
      indexNumber: trimmed,
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not change the index number.');
      return;
    }

    setOpen(false);
    setSuccess(`Index number changed to ${trimmed}.`);
    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
        onClick={() => {
          setError(null);
          setSuccess(null);
          setOpen(true);
        }}
        disabled={busy}
      >
        {busy ? 'Changing…' : 'Change index'}
      </button>
      {error ? <span className="max-w-48 text-xs text-danger">{error}</span> : null}
      {success ? <span className="max-w-48 text-xs text-accent">{success}</span> : null}
      {open ? (
        <PromptDialog
          title={isSelf ? 'Change your admin sign-in index' : 'Change index number'}
          description={
            isSelf
              ? 'Use a dedicated index so your real student index is free to register as a student.'
              : 'This releases any approved-list entry the old index was holding.'
          }
          label="Index number"
          initialValue={indexNumber}
          confirmLabel="Change index"
          busy={busy}
          error={error}
          onConfirm={(value) => void save(value)}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

export function DeleteProfileButton({
  profileId,
  label,
  isSelf,
}: {
  profileId: string;
  label: string;
  isSelf?: boolean;
}) {
  if (isSelf) return null;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  async function remove() {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiDelete(`/api/admin/profiles/${profileId}`);
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not delete the account.');
      return;
    }

    setOpen(false);
    setSuccess('Account deleted.');
    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        className="cv-btn cv-btn-danger px-2 py-1 text-xs"
        onClick={() => {
          setError(null);
          setSuccess(null);
          setOpen(true);
        }}
        disabled={busy}
      >
        {busy ? 'Deleting…' : 'Delete'}
      </button>
      {error ? <span className="max-w-48 text-xs text-danger">{error}</span> : null}
      {success ? <span className="max-w-48 text-xs text-accent">{success}</span> : null}
      {open ? (
        <ConfirmDialog
          title="Delete this account?"
          description={label}
          message="Their sign-in, bookmarks and downloads will be removed. The index number stays approved, so they can register again with a new password."
          confirmLabel="Delete account"
          busy={busy}
          error={error}
          onConfirm={() => void remove()}
          onClose={() => setOpen(false)}
        />
      ) : null}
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
  const [success, setSuccess] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  async function remove() {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await apiDelete(`/api/admin/approved-students/${approvedStudentId}`);
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not remove the index number.');
      return;
    }

    setOpen(false);
    setSuccess(`${indexNumber} removed from the approved list.`);
    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        className="cv-btn cv-btn-danger px-2 py-1 text-xs"
        onClick={() => {
          setError(null);
          setSuccess(null);
          setOpen(true);
        }}
        disabled={busy}
      >
        {busy ? 'Removing…' : 'Delete'}
      </button>
      {error ? <span className="max-w-48 text-xs text-danger">{error}</span> : null}
      {success ? <span className="max-w-48 text-xs text-accent">{success}</span> : null}
      {open ? (
        <ConfirmDialog
          title="Remove this index number?"
          description={indexNumber}
          message="It will no longer be able to register. This cannot be undone from this page."
          confirmLabel="Remove from list"
          busy={busy}
          error={error}
          onConfirm={() => void remove()}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
