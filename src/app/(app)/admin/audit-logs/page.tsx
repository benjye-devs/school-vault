import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { listAuditLogs } from '@/server/services/admin';
import { EmptyState, PageHeader, Pagination } from '@/components/ui';
import { QueueFilters } from '@/components/queue-filters';
import { formatDateTime, roleLabel, titleCase } from '@/lib/format';

export const metadata: Metadata = { title: 'Activity log' };

export default async function AdminAuditLogsPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; page?: string }>;
}) {
  const actor = await requirePageAdmin();
  const params = await searchParams;

  const page = Number.parseInt(params.page ?? '1', 10) || 1;
  const result = await listAuditLogs(actor, { action: params.action, page, pageSize: 40 });

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    if (params.action) query.set('action', params.action);
    query.set('page', String(target));
    return `/admin/audit-logs?${query.toString()}`;
  };

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Administration"
        title="Activity Log"
        description="Review privileged actions across ClassVault with clear timestamps and actors."
      />

      <QueueFilters
        basePath="/admin/audit-logs"
        query={params.action}
        queryParam="action"
        queryLabel="Action"
        queryPlaceholder="e.g. material.approved"
      />

      {result.items.length === 0 ? (
        <EmptyState title="No activity yet" description="Actions will be recorded here as administrators and representatives use the platform." />
      ) : (
        <>
          <div className="grid gap-4">
            {result.items.map((entry) => (
              <article key={entry.id} className="cv-card p-5 sm:p-6">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-mono text-xs font-medium text-navy">{entry.action}</p>
                    {entry.entityType ? <span className="rounded-full bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-muted">{entry.entityType}</span> : null}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint">
                    <span>{entry.actorName ?? 'System'}{entry.actorRole ? ` · ${roleLabel(entry.actorRole)}` : ''}</span>
                    <span>{formatDateTime(entry.createdAt)}</span>
                    {entry.entityId ? <span className="font-mono">ID {entry.entityId.slice(0, 8)}…</span> : null}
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

          <Pagination page={result.page} pageCount={result.pageCount} buildHref={buildHref} />
        </>
      )}

      <p className="text-xs leading-5 text-faint">
        Audit entries are written by the server and cannot be edited or removed from the interface.
      </p>
    </div>
  );
}
