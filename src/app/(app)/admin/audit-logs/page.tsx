import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { listAuditLogs } from '@/server/services/admin';
import { EmptyState, PageHeader, Pagination } from '@/components/ui';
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
    <div className="space-y-6">
      <PageHeader
        title="Activity log"
        description="Every privileged action is recorded: uploads, approvals, role changes and account edits."
      />

      <form action="/admin/audit-logs" method="get" className="cv-card flex flex-wrap items-end gap-3 p-3">
        <div className="min-w-56 flex-1">
          <label className="cv-label text-xs" htmlFor="action">
            Action
          </label>
          <input
            id="action"
            name="action"
            defaultValue={params.action ?? ''}
            placeholder="e.g. material.approved"
            className="cv-input py-1.5 font-mono text-sm"
          />
        </div>
        <button type="submit" className="cv-btn cv-btn-secondary">
          Filter
        </button>
        {params.action ? (
          <a href="/admin/audit-logs" className="cv-btn cv-btn-ghost">
            Clear
          </a>
        ) : null}
      </form>

      {result.items.length === 0 ? (
        <EmptyState title="No entries" description="Nothing has been logged for this filter yet." />
      ) : (
        <>
          <div className="cv-card overflow-x-auto">
            <table className="cv-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((entry) => (
                  <tr key={entry.id}>
                    <td data-label="When" className="whitespace-nowrap text-muted">
                      {formatDateTime(entry.createdAt)}
                    </td>
                    <td data-label="Who" className="text-muted">
                      {entry.actorName ?? 'System'}
                      {entry.actorRole ? (
                        <span className="block text-xs text-faint">
                          {roleLabel(entry.actorRole)}
                        </span>
                      ) : null}
                    </td>
                    <td data-label="Action">
                      <span className="font-mono text-xs">{entry.action}</span>
                    </td>
                    <td data-label="Entity" className="text-xs text-muted">
                      {entry.entityType ?? '—'}
                      {entry.entityId ? (
                        <span className="block font-mono text-[11px] text-faint">
                          {entry.entityId.slice(0, 8)}
                        </span>
                      ) : null}
                    </td>
                    <td data-label="Details" className="max-w-sm truncate text-xs text-muted">
                      {Object.keys(entry.details ?? {}).length > 0
                        ? JSON.stringify(entry.details)
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination page={result.page} pageCount={result.pageCount} buildHref={buildHref} />
        </>
      )}

      <p className="text-xs text-faint">
        Actions are named like <span className="font-mono">material.approved</span> or{' '}
        <span className="font-mono">role.course_rep_assigned</span>. {titleCase('audit')} entries are
        written by the server and cannot be edited or removed from the interface.
      </p>
    </div>
  );
}
