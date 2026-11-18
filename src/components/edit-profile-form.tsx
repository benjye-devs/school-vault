'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiPatch } from '@/lib/client';

/** Let an account holder change their name and add or update their e-mail. */
export function EditProfileForm({
  initialName,
  initialEmail,
}: {
  initialName: string;
  initialEmail: string;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);

    const result = await apiPatch<{
      profile?: { displayName?: string; email?: string | null };
      message?: string;
    }>('/api/auth/profile', {
      displayName: name,
      email,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not update your profile.');
      return;
    }

    const saved = result.data?.profile;
    if (saved?.displayName) setName(saved.displayName);
    if (typeof saved?.email === 'string') setEmail(saved.email);
    setMessage(result.data?.message ?? 'Your profile has been updated.');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="cv-card p-5">
      <h2 className="text-sm font-semibold">Profile details</h2>
      <p className="mt-1 text-sm text-muted">
        Your name is shown to course representatives and administrators. Your email is used only
        for password reset links.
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

        <div>
          <label className="cv-label" htmlFor="email">
            Email address
          </label>
          <input
            id="email"
            name="email"
            type="email"
            className="cv-input"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            autoComplete="email"
            maxLength={254}
          />
          <p className="mt-1 text-xs text-faint">
            Add an address here if you don&apos;t have one, so you can reset your password yourself.
          </p>
        </div>

        <button type="submit" className="cv-btn cv-btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save profile'}
        </button>
      </div>
    </form>
  );
}
