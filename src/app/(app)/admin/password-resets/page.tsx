import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { listResetRequests } from '@/server/services/auth';
import { EmptyState, PageHeader, StatusBadge } from '@/components/ui';
import {
  IssueResetTokenButton,
  RevokeResetButton,
} from '@/components/admin/password-resets-actions';
import { formatDateTime } from '@/lib/format';

export const metadata: Metadata = { title: 'Password resets' };

export default async function AdminPasswordResetsPage() {
  const actor = await requirePageAdmin();
  const requests = await listResetRequests(actor);

  const pending = requests.filter((request) => request.status === 'pending');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Password resets"
        description="Students cannot reset their own password. Issue them a one-time link instead."
      />

      {requests.length === 0 ? (
        <EmptyState
          title="No reset requests"
          description="Requests raised from the sign-in page will appear here."
        />
      ) : (
        <ul className="space-y-2">
          {requests.map((request) => (
            <li key={request.id} className="cv-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-navy">
                      {request.displayName ?? 'Unnamed'}
                    </p>
                    <StatusBadge status={request.status} />
                  </div>
                  <p className="mt-0.5 font-mono text-xs text-muted">{request.indexNumber}</p>
                  {request.reason ? (
                    <p className="mt-1 max-w-xl text-sm text-muted">{request.reason}</p>
                  ) : null}
                  <p className="mt-1 text-xs text-faint">
                    Requested {formatDateTime(request.requestedAt)}
                    {request.expiresAt ? ` · link expires ${formatDateTime(request.expiresAt)}` : ''}
                    {request.usedAt ? ` · used ${formatDateTime(request.usedAt)}` : ''}
                  </p>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-2">
                  {request.status === 'pending' ? (
                    <IssueResetTokenButton requestId={request.id} />
                  ) : null}
                  {request.status === 'issued' ? (
                    <RevokeResetButton requestId={request.id} />
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {pending.length > 0 ? (
        <p className="text-xs text-faint">
          {pending.length} request{pending.length === 1 ? '' : 's'} waiting for a reset link.
        </p>
      ) : null}
    </div>
  );
}
