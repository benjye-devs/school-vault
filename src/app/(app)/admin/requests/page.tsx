import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { listRequests } from '@/server/services/requests';
import { EmptyState, PageHeader, Pagination, StatusBadge } from '@/components/ui';
import { QueueFilters } from '@/components/queue-filters';
import { RequestActions } from '@/components/request-actions';
import { formatDate, semesterLabel, titleCase } from '@/lib/format';

export const metadata: Metadata = { title: 'Manage requests' };

export default async function AdminRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const actor = await requirePageAdmin();
  const params = await searchParams;

  const page = Number.parseInt(params.page ?? '1', 10) || 1;
  const status =
    params.status === 'open' ||
    params.status === 'in_progress' ||
    params.status === 'fulfilled' ||
    params.status === 'rejected'
      ? params.status
      : undefined;

  const result = await listRequests(actor, { status, page, pageSize: 25 });

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    query.set('page', String(target));
    return `/admin/requests?${query.toString()}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manage requests"
        description="Material students have asked for, or reported as wrong."
      />

      <QueueFilters
        basePath="/admin/requests"
        status={status}
        statuses={[
          { value: '', label: 'All' },
          { value: 'open', label: 'Open' },
          { value: 'in_progress', label: 'In progress' },
          { value: 'fulfilled', label: 'Fulfilled' },
          { value: 'rejected', label: 'Rejected' },
        ]}
        queryLabel="Search requests"
        queryPlaceholder="Request title or student"
        alwaysShowSearch={false}
      />

      {result.items.length === 0 ? (
        <EmptyState title="No requests" description="Students have not asked for anything yet." />
      ) : (
        <>
          <ul className="space-y-2">
            {result.items.map((request) => (
              <li key={request.id} className="cv-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-navy">{request.title}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {titleCase(request.kind)}
                      {request.courseName ? ` · ${request.courseName}` : ''}
                      {request.academicYear ? ` · ${request.academicYear}` : ''}
                      {request.semester ? ` · ${semesterLabel(request.semester)}` : ''}
                    </p>
                    {request.notes ? (
                      <p className="mt-1 max-w-2xl text-sm text-muted">{request.notes}</p>
                    ) : null}
                  </div>
                  <StatusBadge status={request.status} />
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                  <p className="text-xs text-faint">
                    {request.requesterName ?? 'Unknown'} · {formatDate(request.createdAt)}
                    {request.materialId ? (
                      <>
                        {' · '}
                        <Link
                          href={`/materials/${request.materialId}`}
                          className="text-accent hover:underline"
                        >
                          linked material
                        </Link>
                      </>
                    ) : null}
                  </p>

                  {request.status !== 'fulfilled' && request.status !== 'rejected' ? (
                    <RequestActions requestId={request.id} canReject />
                  ) : null}
                </div>
              </li>
            ))}
          </ul>

          <Pagination page={result.page} pageCount={result.pageCount} buildHref={buildHref} />
        </>
      )}
    </div>
  );
}
