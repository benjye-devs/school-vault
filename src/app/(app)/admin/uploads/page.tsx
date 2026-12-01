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
    <div className="space-y-8">
      <PageHeader
        eyebrow="Administration"
        title="Review Uploads"
        description="Review pending submissions carefully before they become visible to students."
      />

      {pending.items.length === 0 ? (
        <EmptyState
          title="Nothing to review"
          description="All submissions have been dealt with. New ones will appear here."
        />
      ) : (
        <ul className="grid gap-4">
          {pending.items.map((material) => (
            <li key={material.id} className="cv-card p-5 sm:p-6">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 space-y-3">
                  <div className="space-y-1">
                    <Link href={`/materials/${material.id}`} className="text-base font-semibold text-navy transition hover:text-accent">
                      {material.title}
                    </Link>
                    <p className="text-sm text-muted">
                      {material.courseName}
                      {material.courseCode ? ` (${material.courseCode})` : ''} · {semesterLabel(material.semester)} · {material.academicYear}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint">
                    <span>{material.uploaderName ?? 'Unknown uploader'}</span>
                    <span>{formatDateTime(material.createdAt)}</span>
                    <span>{formatBytes(material.fileSize)}</span>
                    <span className="truncate max-w-full">{material.originalFilename}</span>
                  </div>

                  {material.topic ? <p className="text-sm text-muted"><span className="font-medium text-navy">Topic:</span> {material.topic}</p> : null}
                  {material.description ? <p className="max-w-3xl text-sm leading-6 text-muted">{material.description}</p> : null}
                </div>

                <div className="shrink-0 rounded-2xl border border-line bg-surface-2/20 p-4 lg:w-72">
                  <p className="mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-faint">Moderation</p>
                  <ModerationActions materialId={material.id} canApprove canDelete={false} />
                  <Link href={`/materials/${material.id}`} className="cv-btn cv-btn-ghost mt-2 w-full justify-center">
                    Open details
                  </Link>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
