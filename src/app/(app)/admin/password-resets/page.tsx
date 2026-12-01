import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { listResetRequests } from '@/server/services/auth';
import { EmptyState, PageHeader, StatusBadge } from '@/components/ui';
import { ResetRequestActions } from '@/components/admin/password-resets-actions';
import { formatDateTime } from '@/lib/format';

export const metadata: Metadata = { title: 'Password resets' };

export default async function AdminPasswordResetsPage() {
  const actor = await requirePageAdmin();
  const requests = await listResetRequests(actor);

  const pending = requests.filter((request) => request.status === 'pending');

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Administration"
        title="Password Resets"
        description="Issue secure one-time reset links and review recent recovery requests."
      />

      {requests.length === 0 ? (
        <EmptyState
          title="No reset requests"
          description="Requests raised from the sign-in page will appear here."
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <span className="rounded-full bg-surface-2 px-3 py-1.5 text-xs font-medium text-muted">{requests.length} total</span>
            <span className="rounded-full bg-warn-soft px-3 py-1.5 text-xs font-medium text-warn">{pending.length} pending</span>
          </div>
          <ul className="grid gap-4">
            {requests.map((request) => (
              <li key={request.id} className="cv-card p-5 sm:p-6">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-base font-semibold text-navy">{request.displayName ?? 'Unnamed'}</p>
                      <StatusBadge status={request.status} />
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint">
                      <span className="font-mono">{request.indexNumber}</span>
                      <span>Requested {formatDateTime(request.requestedAt)}</span>
                      {request.expiresAt ? <span>Expires {formatDateTime(request.expiresAt)}</span> : null}
                      {request.usedAt ? <span>Used {formatDateTime(request.usedAt)}</span> : null}
                    </div>
                    {request.reason ? <p className="max-w-3xl rounded-xl bg-surface-2/30 px-3 py-2 text-sm text-muted">{request.reason}</p> : null}
                  </div>

                  <div className="shrink-0 rounded-2xl border border-line bg-surface-2/20 p-4 lg:w-80">
                    <p className="mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-faint">Recovery action</p>
                    <ResetRequestActions requestId={request.id} status={request.status} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
