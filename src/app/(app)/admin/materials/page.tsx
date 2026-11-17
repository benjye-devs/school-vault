import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { listMaterials } from '@/server/services/materials';
import { EmptyState, PageHeader, Pagination, StatusBadge } from '@/components/ui';
import { QueueFilters } from '@/components/queue-filters';
import { ModerationActions } from '@/components/admin/moderation-actions';
import { formatBytes, formatDateTime, semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Manage materials' };

export default async function AdminMaterialsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; page?: string }>;
}) {
  const actor = await requirePageAdmin();
  const params = await searchParams;

  const page = Number.parseInt(params.page ?? '1', 10) || 1;
  const status =
    params.status === 'pending' || params.status === 'approved' || params.status === 'rejected'
      ? params.status
      : undefined;

  const result = await listMaterials(actor, {
    status,
    q: params.q,
    page,
    pageSize: 25,
  });

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    if (params.q) query.set('q', params.q);
    query.set('page', String(target));
    return `/admin/materials?${query.toString()}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manage materials"
        description="Every material in the library, whatever its status."
      />

      <QueueFilters
        basePath="/admin/materials"
        status={status}
        statuses={[
          { value: '', label: 'All' },
          { value: 'pending', label: 'Pending review' },
          { value: 'approved', label: 'Approved' },
          { value: 'rejected', label: 'Rejected' },
        ]}
        query={params.q}
        queryPlaceholder="Title, course, uploader"
      />

      {result.items.length === 0 ? (
        <EmptyState title="No material matches" description="Try a different filter." />
      ) : (
        <>
          <ul className="space-y-3">
            {result.items.map((material) => (
              <li key={material.id} className="cv-card p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/materials/${material.id}`}
                        className="text-[15px] font-medium text-navy hover:text-accent hover:underline"
                      >
                        {material.title}
                      </Link>
                      <StatusBadge status={material.status} />
                    </div>
                    <p className="mt-0.5 text-sm text-muted">
                      {material.courseName}
                      {material.courseCode ? ` (${material.courseCode})` : ''} ·{' '}
                      {semesterLabel(material.semester)} · {material.academicYear}
                    </p>
                    <p className="mt-1 text-xs text-faint">
                      {material.uploaderName ?? 'Unknown'} · {formatDateTime(material.createdAt)} ·{' '}
                      {formatBytes(material.fileSize)}
                    </p>
                    {material.status === 'rejected' && material.moderationFeedback ? (
                      <p className="mt-1 text-xs text-danger">{material.moderationFeedback}</p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Link
                      href={`/materials/${material.id}/edit`}
                      className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
                    >
                      Edit
                    </Link>
                    <ModerationActions
                      materialId={material.id}
                      canApprove={material.status !== 'approved'}
                      canDelete
                    />
                  </div>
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
