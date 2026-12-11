import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { getAdminSecurityOverview, listAuditLogs } from '@/server/services/admin';
import { EmptyState, PageHeader, Pagination, StatTile } from '@/components/ui';
import { QueueFilters } from '@/components/queue-filters';
import { formatDateTime, roleLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Security & Audit' };

export default async function AdminSecurityPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requirePageAdmin();
  const sp = await searchParams;
  const page = Number.parseInt(sp.page ?? '1', 10) || 1;
  const [overview, audit] = await Promise.all([
    getAdminSecurityOverview(actor),
    listAuditLogs(actor, { action: sp.action?.trim() || undefined, actorId: sp.actorId?.trim() || undefined, page, pageSize: 30 }),
  ]);

  const buildHref = (target: number) => {
    const q = new URLSearchParams();
    if (sp.action) q.set('action', sp.action);
    if (sp.actorId) q.set('actorId', sp.actorId);
    q.set('page', String(target));
    return `/admin/security?${q.toString()}`;
  };

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Administration" title="Security & Audit Logs" description="Monitor privileged actions and session state. Audit records are written server-side and are not editable from the UI." />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Active sessions" value={overview.activeSessions ?? 'Unavailable'} hint={overview.activeSessionsApproximate ? 'Approximate / limited visibility' : 'Active now'} />
        <StatTile label="Suspended accounts" value={overview.suspendedAccounts} />
        <StatTile label="Disabled accounts" value={overview.disabledAccounts} />
        <StatTile label="Admins" value={overview.adminCount} />
      </section>

      <section className="cv-card p-5 sm:p-6">
        <h2 className="text-base font-semibold text-navy">Coverage / limits</h2>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Audit log captures server-side privileged actions recorded via <code className="font-mono text-xs">public.write_audit</code> (material moderation, role changes, settings, password resets, etc.).</li>
          <li>Login success/failure telemetry exists in server logs; there is no dedicated DB login-attempt table in the current schema, so failed-login history is not fabricated here.</li>
          <li>Session revocation exists for password reset flows; there is no per-session admin revocation UI in the current schema/service layer.</li>
          <li>Active session totals are shown only when a secure admin-only aggregate count is available; otherwise the UI reports them as unavailable rather than guessing.</li>
        </ul>
      </section>

      <section className="space-y-4">
        <h2 className="text-base font-semibold text-navy">Audit log</h2>
        <QueueFilters basePath="/admin/security" query={sp.action} queryParam="action" queryLabel="Action" queryPlaceholder="e.g. material.approved" />
        <form className="cv-card flex flex-col gap-3 p-4 sm:flex-row sm:items-end" method="get" action="/admin/security">
          {sp.action ? <input type="hidden" name="action" value={sp.action} /> : null}
          <div className="min-w-0 flex-1">
            <label className="cv-label" htmlFor="actorId">Actor ID (optional)</label>
            <input id="actorId" name="actorId" defaultValue={sp.actorId ?? ''} className="cv-input font-mono text-xs" placeholder="profile UUID" />
          </div>
          <button type="submit" className="cv-btn cv-btn-secondary">Filter</button>
        </form>
        {audit.items.length === 0 ? <EmptyState title="No audit entries found" description="Try a different action or actor filter." /> : (
          <div className="grid gap-4">
            {audit.items.map((entry) => (
              <article key={entry.id} className="cv-card p-5 sm:p-6">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-mono text-xs font-medium text-navy">{entry.action}</p>
                    {entry.entityType ? <span className="rounded-full bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-muted">{entry.entityType}</span> : null}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint">
                    <span>{entry.actorName ?? 'System'}{entry.actorRole ? ` ? ${roleLabel(entry.actorRole)}` : ''}</span>
                    <span>{formatDateTime(entry.createdAt)}</span>
                    {entry.actorId ? <span className="font-mono">actor {entry.actorId.slice(0,8)}?</span> : null}
                    {entry.entityId ? <span className="font-mono">entity {entry.entityId.slice(0,8)}?</span> : null}
                    {entry.ipAddress ? <span className="font-mono">ip {entry.ipAddress}</span> : null}
                  </div>
                  {Object.keys(entry.details ?? {}).length > 0 ? (
                    <details className="rounded-xl border border-line bg-surface-2/20 px-3 py-2">
                      <summary className="cursor-pointer text-xs font-medium text-muted">View details</summary>
                      <pre className="mt-2 overflow-x-auto whitespace-pre-wrap text-[11px] leading-5 text-faint">{JSON.stringify(entry.details, null, 2)}</pre>
                    </details>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        )}
        <Pagination page={audit.page} pageCount={audit.pageCount} buildHref={buildHref} />
      </section>
    </div>
  );
}
