'use client';

import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '@/lib/client';

interface LinkStatus {
  linked: boolean;
  telegramUsername: string | null;
  linkedAt: string | null;
  canLink: boolean;
}

interface LinkCodeResponse {
  code: string;
  expiresAt: string;
  botUsername: string;
  ok: boolean;
}

/**
 * Course representatives link their Telegram account using a short-lived,
 * single-use code generated here. The code is shown once; only its hash is
 * stored on the server.
 */
export function TelegramLinkPanel() {
  const [status, setStatus] = useState<LinkStatus | null>(null);
  const [code, setCode] = useState<LinkCodeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiGet<{ status: LinkStatus }>('/api/telegram/link').then((result) => {
      if (cancelled) return;
      if (result.ok && result.data?.status) setStatus(result.data.status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function generateCode() {
    setBusy(true);
    setError(null);
    setMessage(null);
    setCode(null);
    const result = await apiPost<LinkCodeResponse>('/api/telegram/link-code', {});
    setBusy(false);
    if (!result.ok || !result.data?.code) {
      setError(result.error ?? 'Could not generate a link code.');
      return;
    }
    setCode(result.data);
  }

  async function unlink() {
    setBusy(true);
    setError(null);
    setMessage(null);
    const result = await apiPost('/api/telegram/unlink', {});
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not unlink this Telegram account.');
      return;
    }
    setCode(null);
    setStatus((current) => current ? { ...current, linked: false, telegramUsername: null, linkedAt: null } : current);
    setMessage('Telegram account unlinked.');
  }

  if (!status) {
    return (
      <section className="cv-card p-5">
        <h2 className="text-sm font-semibold">Telegram submissions</h2>
        <p className="mt-2 text-sm text-muted">Checking your Telegram link…</p>
      </section>
    );
  }

  if (!status.canLink) {
    return (
      <section className="cv-card p-5">
        <h2 className="text-sm font-semibold">Telegram submissions</h2>
        <p className="mt-2 text-sm text-muted">
          Only approved, active course representatives can link Telegram and submit materials.
        </p>
      </section>
    );
  }

  return (
    <section className="cv-card p-5">
      <h2 className="text-sm font-semibold">Telegram submissions</h2>
      <p className="mt-2 text-sm text-muted">
        Link your Telegram account to @{code?.botUsername ?? 'GCTU_ClassVaultBot'} and submit PDF, PPT, or PPTX
        materials for courses you represent. Submissions enter the normal administrator review queue.
      </p>

      {status.linked ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm">
            Linked{status.telegramUsername ? ` as @${status.telegramUsername}` : ''}.
          </p>
          <button type="button" className="cv-btn cv-btn-secondary" onClick={unlink} disabled={busy}>
            Unlink Telegram
          </button>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <button type="button" className="cv-btn cv-btn-primary" onClick={generateCode} disabled={busy}>
            Generate link code
          </button>
          {code ? (
            <div className="rounded-lg border border-line bg-surface-2 p-3 text-sm">
              <p className="text-xs uppercase tracking-wide text-faint">Send this to the bot</p>
              <p className="mt-1 select-all font-mono text-lg">/link {code.code}</p>
              <p className="mt-2 text-xs text-muted">
                Expires {new Date(code.expiresAt).toLocaleTimeString()}. The code works once and cannot be reused.
              </p>
            </div>
          ) : null}
        </div>
      )}

      {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}
      {message ? <p className="mt-3 text-sm text-success">{message}</p> : null}
    </section>
  );
}
