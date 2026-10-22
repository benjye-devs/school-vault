import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { listMaterials } from '@/server/services/materials';
import { EmptyState, PageHeader } from '@/components/ui';
import { ModerationActions } from '@/components/admin/moderation-actions';
import { formatBytes, formatDateTime, semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Review uploads' };

export default async function AdminUploadsPage() {
  const actor = await requirePageAdmin();
  const pending = await listMaterials(actor, { status: 'pending', pageSize: 50 });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Review uploads"
        description="Every submission waits here until an administrator approves or rejects it."
      />

      {pending.items.length === 0 ? (
        <EmptyState
          title="Nothing to review"
          description="All submissions have been dealt with. New ones will appear here."
        />
      ) : (
        <ul className="space-y-3">
          {pending.items.map((material) => (
            <li key={material.id} className="cv-card p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <Link
                    href={`/materials/${material.id}`}
                    className="text-[15px] font-medium text-navy hover:text-accent hover:underline"
                  >
                    {material.title}
                  </Link>
                  <p className="mt-0.5 text-sm text-muted">
                    {material.courseName}
                    {material.courseCode ? ` (${material.courseCode})` : ''} ·{' '}
                    {semesterLabel(material.semester)} · {material.academicYear}
                  </p>
                  {material.topic ? (
                    <p className="mt-0.5 text-sm text-muted">Topic: {material.topic}</p>
                  ) : null}
                  {material.description ? (
                    <p className="mt-2 max-w-2xl text-sm text-muted">{material.description}</p>
                  ) : null}
                  <p className="mt-2 text-xs text-faint">
                    {material.uploaderName ?? 'Unknown'} · {formatDateTime(material.createdAt)} ·{' '}
                    {formatBytes(material.fileSize)} · {material.originalFilename}
                  </p>
                </div>

                <div className="shrink-0">
                  <ModerationActions materialId={material.id} canApprove canDelete={false} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
