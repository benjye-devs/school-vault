import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { getAdminIntegrationStatus } from '@/server/services/admin';
import { PageHeader, StatTile } from '@/components/ui';

export const metadata: Metadata = { title: 'AI & Integrations' };

function statusPill(ok: boolean, labelOk = 'Configured', labelNo = 'Not configured') {
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${ok ? 'bg-ok-soft text-ok ring-ok/10' : 'bg-surface-2 text-muted ring-line'}`}>{ok ? labelOk : labelNo}</span>;
}

export default async function AdminIntegrationsPage() {
  const actor = await requirePageAdmin();
  const status = await getAdminIntegrationStatus(actor);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Administration" title="AI & Integrations" description="Operational status for integrations already present in the codebase. Secrets are never displayed." />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="AI study sessions" value={status.ai.studySessions} />
        <StatTile label="AI quiz attempts" value={status.ai.quizAttempts} />
        <StatTile label="Telegram links" value={status.telegram.activeLinks} hint={`${status.telegram.revokedLinks} revoked`} />
        <StatTile label="Storage driver" value={status.storage.driver ?? 'unknown'} />
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="cv-card p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3"><h2 className="text-base font-semibold text-navy">AI provider</h2>{statusPill(status.ai.configured)}</div>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-xs font-medium uppercase tracking-wide text-faint">Provider configured</dt><dd className="mt-1 text-muted">{status.ai.configured ? 'Yes (server env)' : 'No'}</dd></div>
            <div><dt className="text-xs font-medium uppercase tracking-wide text-faint">Primary (Gemini) model</dt><dd className="mt-1 text-muted">{status.ai.model ?? 'Not set'}</dd></div>
            <div><dt className="text-xs font-medium uppercase tracking-wide text-faint">Fallback (OpenAI-compatible)</dt><dd className="mt-1 text-muted">{status.ai.fallbackConfigured ? `Yes — ${status.ai.fallbackModel ?? 'configured model'}` : 'Not set'}</dd></div>
            <div><dt className="text-xs font-medium uppercase tracking-wide text-faint">Stored study sessions</dt><dd className="mt-1 text-muted">{status.ai.studySessions}</dd></div>
            <div><dt className="text-xs font-medium uppercase tracking-wide text-faint">Stored quiz attempts</dt><dd className="mt-1 text-muted">{status.ai.quizAttempts}</dd></div>
          </dl>
          <p className="text-xs text-faint">API keys are server-side only and are not exposed to admins or clients. No AI quota/billing controls exist in the current schema.</p>
        </section>

        <section className="cv-card p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3"><h2 className="text-base font-semibold text-navy">Telegram</h2>{statusPill(status.telegram.configured)}</div>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-xs font-medium uppercase tracking-wide text-faint">Bot configured</dt><dd className="mt-1 text-muted">{status.telegram.configured ? 'Yes (server env)' : 'No'}</dd></div>
            <div><dt className="text-xs font-medium uppercase tracking-wide text-faint">Bot username</dt><dd className="mt-1 text-muted">{status.telegram.botUsername ?? 'Not set'}</dd></div>
            <div><dt className="text-xs font-medium uppercase tracking-wide text-faint">Active linked accounts</dt><dd className="mt-1 text-muted">{status.telegram.activeLinks}</dd></div>
            <div><dt className="text-xs font-medium uppercase tracking-wide text-faint">Pending link codes</dt><dd className="mt-1 text-muted">{status.telegram.pendingLinkCodes}</dd></div>
          </dl>
          <p className="text-xs text-faint">Bot tokens/webhook secrets are never shown. Current implementation supports account linking and material upload workflows; there is no admin Telegram message/broadcast UI in the codebase.</p>
        </section>
      </div>

      <section className="cv-card p-5 sm:p-6 space-y-3">
        <div className="flex items-center justify-between gap-3"><h2 className="text-base font-semibold text-navy">Storage / file services</h2>{statusPill(status.storage.configured, 'Available', 'Unavailable')}</div>
        <p className="text-sm text-muted">Driver: <span className="font-medium text-navy">{status.storage.driver ?? 'Unknown'}</span>. Bucket: <span className="font-medium text-navy">{status.storage.bucket ?? 'N/A'}</span>.</p>
        <p className="text-xs text-faint">File operations use the server-side storage driver. This UI does not expose storage keys or signed credentials.</p>
      </section>
    </div>
  );
}
