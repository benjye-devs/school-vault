import Link from 'next/link';
import { Download, Eye, FileText, Pencil } from 'lucide-react';
import type { Material } from '@/lib/types';
import { BookmarkToggle } from '@/components/bookmark-toggle';
import { Badge, StatusBadge } from '@/components/ui';
import { fileTypeLabel, formatBytes, formatDate, uploaderLabel } from '@/lib/format';

/**
 * Resource card used by the course library. Preview, download and bookmarking
 * reuse the same server-authorised routes as the rest of ClassVault.
 */
export function CourseMaterialCard({
  material,
  editHref,
}: {
  material: Material;
  editHref?: string;
}) {
  return (
    <article className="cv-card cv-enter flex min-w-0 flex-col gap-3 p-4 transition-colors hover:border-line-strong">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted">
          <FileText size={17} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <Link
              href={`/materials/${material.id}`}
              className="min-w-0 truncate text-[15px] font-medium text-navy hover:text-accent"
            >
              {material.title}
            </Link>
            {editHref ? (
              <Link
                href={editHref}
                className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent hover:underline"
              >
                <Pencil size={12} aria-hidden />
                Edit
              </Link>
            ) : null}
          </div>
          <p className="mt-0.5 truncate text-xs text-faint">
            {material.topic ? `${material.topic} · ` : ''}
            {material.originalFilename}
          </p>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
        <div className="min-w-0">
          <dt className="text-faint">File type</dt>
          <dd className="mt-0.5 truncate font-medium text-ink">{fileTypeLabel(material.fileType)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-faint">Uploaded</dt>
          <dd className="mt-0.5 font-medium text-ink">{formatDate(material.createdAt)}</dd>
        </div>
        <div className="col-span-2 min-w-0">
          <dt className="text-faint">Uploaded by</dt>
          <dd className="mt-0.5 truncate font-medium text-ink">
            {uploaderLabel(material.uploaderName, material.uploaderRole)}
          </dd>
        </div>
      </dl>

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs text-faint">
        <Badge>{formatBytes(material.fileSize)}</Badge>
        {material.status !== 'approved' ? <StatusBadge status={material.status} /> : null}
        <div className="ml-auto flex items-center gap-1">
          <Link
            href={`/materials/${material.id}`}
            className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
            aria-label={`Preview ${material.title}`}
          >
            <Eye size={15} aria-hidden />
            Preview
          </Link>
          <a
            href={`/api/materials/${material.id}/file?disposition=attachment`}
            className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
            aria-label={`Download ${material.title}`}
          >
            <Download size={15} aria-hidden />
            Download
          </a>
          <BookmarkToggle
            materialId={material.id}
            initialBookmarked={material.bookmarked ?? false}
            compact
          />
        </div>
      </div>
    </article>
  );
}
