import Link from 'next/link';
import {
  Archive,
  Clapperboard,
  Download,
  File,
  FileText,
  Image as ImageIcon,
  Presentation,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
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

type MaterialKind = {
  icon: LucideIcon;
  tileClass: string;
};

/** Pick an icon + tint for a material from its content type / filename. */
function materialKind(material: Material): MaterialKind {
  const type = (material.fileType ?? '').toLowerCase();
  const name = (material.originalFilename ?? '').toLowerCase();
  if (type.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/.test(name)) {
    return {
      icon: Clapperboard,
      tileClass: 'bg-violet-500/10 text-violet-600 dark:text-violet-300',
    };
  }
  if (type.startsWith('image/') || /\.(png|jpg|jpeg|gif|webp|svg)$/.test(name)) {
    return {
      icon: ImageIcon,
      tileClass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    };
  }
  if (type.includes('presentation') || /\.(ppt|pptx|odp)$/.test(name)) {
    return {
      icon: Presentation,
      tileClass: 'bg-orange-500/10 text-orange-600 dark:text-orange-300',
    };
  }
  if (type.includes('word') || type.includes('msword') || /\.(doc|docx|odt|rtf)$/.test(name)) {
    return {
      icon: FileText,
      tileClass: 'bg-sky-500/10 text-sky-600 dark:text-sky-300',
    };
  }
  if (type === 'application/pdf' || name.endsWith('.pdf')) {
    return {
      icon: FileText,
      tileClass: 'bg-red-500/10 text-red-600 dark:text-red-300',
    };
  }
  if (/\.(zip|rar|7z|tar|gz)$/.test(name) || type.includes('zip') || type.includes('compressed')) {
    return {
      icon: Archive,
      tileClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
    };
  }
  return {
    icon: File,
    tileClass: 'bg-accent-soft text-accent',
  };
}

export function MaterialCard({
  material,
  editHref,
}: {
  material: Material;
  /** Present only when the viewer may edit this material. */
  editHref?: string;
}) {
  const kind = materialKind(material);
  const KindIcon = kind.icon;
  const uploader = material.uploaderName
    ? uploaderLabel(material.uploaderName, material.uploaderRole)
    : null;

  return (
    <article className="group cv-card flex flex-col gap-3 p-5 transition duration-200 hover:-translate-y-0.5 hover:border-accent/20 hover:shadow-md">
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${kind.tileClass}`}
          aria-hidden="true"
        >
          <KindIcon size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <Link
              href={`/materials/${material.id}`}
              className="block min-w-0 flex-1 text-[15px] font-semibold leading-6 text-navy transition [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden hover:text-accent-hover"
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
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <span className="rounded-full bg-surface-2 px-2 py-0.5 font-semibold text-navy/80">
              {material.courseCode ?? material.courseName}
            </span>
            <span className="truncate">
              {material.courseCode ? material.courseName : semesterLabel(material.semester)}
              {material.courseCode ? ` · ${semesterLabel(material.semester)} ${material.academicYear}` : ''}
            </span>
          </p>
        </div>
      </div>

      {material.topic ? (
        <p className="text-sm text-muted">
          <span className="font-medium text-navy">Topic:</span> {material.topic}
        </p>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-line pt-3 text-xs text-faint">
        <Badge>{fileTypeLabel(material.fileType)}</Badge>
        <span>{formatBytes(material.fileSize)}</span>
        <span aria-hidden>·</span>
        <span>{formatDate(material.createdAt)}</span>
        {uploader ? (
          <>
            <span aria-hidden>·</span>
            <span className="truncate">{uploader}</span>
          </>
        ) : null}
        {material.bookmarked ? (
          <span className="rounded-full bg-accent-soft px-2 py-0.5 font-medium text-accent-hover">
            Saved
          </span>
        ) : null}
        {material.status !== 'approved' ? (
          <StatusBadge status={material.status} />
        ) : null}
        <span className="ml-auto">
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
