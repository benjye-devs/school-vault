'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiPatch } from '@/lib/client';

/** Let an account holder change the name shown to their class. */
export function EditProfileForm({ initialName }: { initialName: string }) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);

    const result = await apiPatch<{ profile?: { displayName?: string } }>('/api/auth/profile', {
      displayName: name,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not update your name.');
      return;
    }

    const saved = result.data?.profile?.displayName;
    if (saved) setName(saved);
    setMessage('Your name has been updated.');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="cv-card p-5">
      <h2 className="text-sm font-semibold">Profile details</h2>
      <p className="mt-1 text-sm text-muted">
        This is the name your course representatives and administrators see.
      </p>

      <div className="mt-4 space-y-4">
        {error ? (
          <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        {message ? (
          <p role="status" className="rounded-lg border border-ok/20 bg-ok-soft px-3 py-2 text-sm text-ok">
            {message}
          </p>
        ) : null}

        <div>
          <label className="cv-label" htmlFor="displayName">
            Full name
          </label>
          <input
            id="displayName"
            name="displayName"
            className="cv-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="name"
            minLength={2}
            maxLength={120}
            required
          />
        </div>

        <button type="submit" className="cv-btn cv-btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save name'}
        </button>
      </div>
    </form>
  );
}
