'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiPost } from '@/lib/client';

export function AddApprovedStudentForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);

    const form = new FormData(event.currentTarget);
    const result = await apiPost('/api/admin/approved-students', {
      indexNumber: String(form.get('indexNumber') ?? ''),
      fullName: String(form.get('fullName') ?? '') || null,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not approve that index number.');
      return;
    }

    setMessage(
      'Index number approved. The student can register and start using the library immediately.',
    );
    (event.target as HTMLFormElement).reset();
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="cv-card p-4">
      <h2 className="text-sm font-semibold">Approve an index number</h2>
      <p className="mt-1 text-xs text-muted">
        Only approved index numbers may register. One index number can create exactly one account.
      </p>

      <div className="mt-3 space-y-3">
        {error ? <p className="text-xs text-danger">{error}</p> : null}
        {message ? <p className="text-xs text-ok">{message}</p> : null}

        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="flex-1">
            <label className="cv-label text-xs" htmlFor="indexNumber">
              Index number
            </label>
            <input
              id="indexNumber"
              name="indexNumber"
              className="cv-input"
              placeholder="CSC/2021/001"
              required
            />
          </div>
          <div className="flex-1">
            <label className="cv-label text-xs" htmlFor="fullName">
              Full name <span className="font-normal text-faint">(optional)</span>
            </label>
            <input id="fullName" name="fullName" className="cv-input" />
          </div>
        </div>

        <button type="submit" className="cv-btn cv-btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Approve index number'}
        </button>
      </div>
    </form>
  );
}

export function ImportApprovedStudentsForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);

    const form = new FormData(event.currentTarget);

    try {
      const response = await fetch('/api/admin/approved-students/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: String(form.get('content') ?? '') }),
      });

      let payload: Record<string, unknown> = {};
      try {
        payload = (await response.json()) as Record<string, unknown>;
      } catch {
        payload = {};
      }

      if (!response.ok) {
        setError(typeof payload.error === 'string' ? payload.error : 'The import failed.');
        return;
      }

      const summary = payload.result as
        | { added: number; skipped: number; failed: number; total: number }
        | undefined;
      setResult(
        `Processed ${summary?.total ?? 0} line(s): ${summary?.added ?? 0} added, ${summary?.skipped ?? 0} skipped, ${summary?.failed ?? 0} invalid.`,
      );
      (event.target as HTMLFormElement).reset();
      router.refresh();
    } catch {
      setError('The import could not reach the server. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="cv-card p-4">
      <h2 className="text-sm font-semibold">Import a list</h2>
      <p className="mt-1 text-xs text-muted">
        One index number per line. An optional full name may follow a comma. A header row is
        ignored.
      </p>

      <div className="mt-3 space-y-3">
        {error ? <p className="text-xs text-danger">{error}</p> : null}
        {result ? <p className="text-xs text-ok">{result}</p> : null}

        <label className="cv-label text-xs" htmlFor="content">
          Index numbers
        </label>
        <textarea
          id="content"
          name="content"
          rows={6}
          className="cv-input resize-y font-mono text-xs"
          placeholder={'index_number\nCSC/2021/001, Ada Mensah\nCSC/2021/002'}
        />

        <button type="submit" className="cv-btn cv-btn-secondary" disabled={busy}>
          {busy ? 'Importing…' : 'Import index numbers'}
        </button>
      </div>
    </form>
  );
}
