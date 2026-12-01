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
    <div className="space-y-8">
      <PageHeader
        eyebrow="Administration"
        title="Manage Requests"
        description="Track student material requests, respond clearly, and keep course support moving."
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
      />

      {result.items.length === 0 ? (
        <EmptyState title="No requests" description="Students have not asked for anything yet." />
      ) : (
        <>
          <ul className="grid gap-4">
            {result.items.map((request) => (
              <li key={request.id} className="cv-card p-5 sm:p-6">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-base font-semibold text-navy">{request.title}</p>
                      <StatusBadge status={request.status} />
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint">
                      <span>{titleCase(request.kind)}</span>
                      <span>{request.courseName ?? 'General'}</span>
                      {request.academicYear ? <span>{request.academicYear}</span> : null}
                      {request.semester ? <span>{semesterLabel(request.semester)}</span> : null}
                      <span>{request.requesterName ?? 'Unknown'}</span>
                      <span>{formatDate(request.createdAt)}</span>
                    </div>
                    {request.notes ? <p className="max-w-3xl text-sm leading-6 text-muted">{request.notes}</p> : null}
                    {request.materialId ? (
                      <Link href={`/materials/${request.materialId}`} className="text-sm font-medium text-accent hover:underline">
                        View linked material
                      </Link>
                    ) : null}
                  </div>

                  {request.status !== 'fulfilled' && request.status !== 'rejected' ? (
                    <div className="shrink-0 rounded-2xl border border-line bg-surface-2/20 p-4 lg:w-72">
                      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-faint">Actions</p>
                      <RequestActions requestId={request.id} canReject />
                    </div>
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
