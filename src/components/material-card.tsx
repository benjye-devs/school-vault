import Link from 'next/link';
import { FileText, Download } from 'lucide-react';
import type { Material } from '@/lib/types';
import { BookmarkToggle } from '@/components/bookmark-toggle';
import {
  formatBytes,
  formatDate,
  semesterLabel,
  fileTypeLabel,
  uploaderLabel,
} from '@/lib/format';
import { Badge, StatusBadge } from '@/components/ui';

export function MaterialCard({
  material,
  editHref,
}: {
  material: Material;
  /** Present only when the viewer may edit this material. */
  editHref?: string;
}) {
  return (
    <article className="group cv-card flex flex-col gap-3 p-5 transition duration-200 hover:-translate-y-0.5 hover:border-accent/20 hover:shadow-md">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
          <FileText size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <Link
              href={`/materials/${material.id}`}
              className="block min-w-0 flex-1 text-[15px] font-semibold leading-6 text-navy transition hover:text-accent-hover"
            >
              {material.title}
            </Link>
            {editHref ? (
              <Link
                href={editHref}
                className="shrink-0 text-xs font-medium text-accent hover:underline"
              >
                Edit
              </Link>
            ) : null}
          </div>
          <p className="mt-0.5 truncate text-sm text-muted">
            {material.courseName}
            {material.courseCode ? ` (${material.courseCode})` : ''} · {semesterLabel(material.semester)}{' '}
            · {material.academicYear}
          </p>
        </div>
      </div>

      {material.topic ? (
        <p className="text-sm text-muted">
          <span className="font-medium text-navy">Topic:</span> {material.topic}
        </p>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs text-faint">
        <Badge>{fileTypeLabel(material.fileType)}</Badge>
        <span>{formatBytes(material.fileSize)}</span>
        <span aria-hidden>·</span>
        <span>{formatDate(material.createdAt)}</span>
        {material.status !== 'approved' ? (
          <span className="ml-auto">
            <StatusBadge status={material.status} />
          </span>
        ) : null}
        <span className={material.status !== 'approved' ? '' : 'ml-auto'}>
          <BookmarkToggle
            materialId={material.id}
            initialBookmarked={material.bookmarked ?? false}
            compact
          />
        </span>
      </div>
    </article>
  );
}

export function MaterialList({
  materials,
  editHref,
}: {
  materials: Material[];
  /** Return an edit URL only for files the viewer may change. */
  editHref?: (material: Material) => string | undefined;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {materials.map((material) => (
        <MaterialCard
          key={material.id}
          material={material}
          editHref={editHref?.(material)}
        />
      ))}
    </div>
  );
}

export function MaterialRow({ material }: { material: Material }) {
  return (
    <tr>
      <td data-label="Title">
        <Link
          href={`/materials/${material.id}`}
          className="font-medium text-navy hover:text-accent hover:underline"
        >
          {material.title}
        </Link>
        {material.topic ? (
          <p className="mt-0.5 text-xs text-muted">{material.topic}</p>
        ) : null}
      </td>
      <td data-label="Course" className="text-muted">
        {material.courseName}
        {material.courseCode ? ` (${material.courseCode})` : ''}
      </td>
      <td data-label="Term" className="whitespace-nowrap text-muted">
        {semesterLabel(material.semester)} · {material.academicYear}
      </td>
      <td data-label="Uploaded by" className="whitespace-nowrap text-muted">
        {uploaderLabel(material.uploaderName, material.uploaderRole)}
      </td>
      <td data-label="Uploaded" className="whitespace-nowrap text-muted">
        {formatDate(material.createdAt)}
      </td>
      <td data-label="Status" className="whitespace-nowrap">
        <StatusBadge status={material.status} />
      </td>
      <td data-label="Actions" className="whitespace-nowrap">
        <a
          href={`/api/materials/${material.id}/file?disposition=attachment`}
          className="cv-btn cv-btn-ghost px-2"
          title="Download"
        >
          <Download size={16} />
          <span className="sr-only">Download {material.title}</span>
        </a>
      </td>
    </tr>
  );
}
