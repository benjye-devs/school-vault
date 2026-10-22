'use client';

import { useState } from 'react';
import { apiPost } from '@/lib/client';

export function ChangePasswordForm() {
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);

    const form = new FormData(event.currentTarget);
    const result = await apiPost('/api/auth/password', {
      currentPassword: String(form.get('currentPassword') ?? ''),
      newPassword: String(form.get('newPassword') ?? ''),
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not change your password.');
      return;
    }

    setMessage('Your password has been changed. Other devices have been signed out.');
    (event.target as HTMLFormElement).reset();
  }

  return (
    <form onSubmit={onSubmit} className="cv-card p-5">
      <h2 className="text-sm font-semibold">Change password</h2>
      <p className="mt-1 text-sm text-muted">
        Changing your password signs out every other device.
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
          <label className="cv-label" htmlFor="currentPassword">
            Current password
          </label>
          <input
            id="currentPassword"
            name="currentPassword"
            type="password"
            className="cv-input"
            autoComplete="current-password"
            required
          />
        </div>

        <div>
          <label className="cv-label" htmlFor="newPassword">
            New password
          </label>
          <input
            id="newPassword"
            name="newPassword"
            type="password"
            className="cv-input"
            autoComplete="new-password"
            required
          />
          <p className="mt-1 text-xs text-faint">
            At least 10 characters, including a letter and a number.
          </p>
        </div>

        <button type="submit" className="cv-btn cv-btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Change password'}
        </button>
      </div>
    </form>
  );
}
