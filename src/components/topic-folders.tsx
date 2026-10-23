import Link from 'next/link';
import { Folder, FolderOpen } from 'lucide-react';

export interface FolderItem {
  topic: string | null;
  count: number;
}

/**
 * The topic folders of one course.
 *
 * A course is the outer folder; its topics are the inner ones. Clicking a
 * folder narrows the course page to just the slides filed under that topic,
 * which keeps a long course from turning into one undifferentiated list.
 */
export function TopicFolders({
  courseId,
  folders,
}: {
  courseId: string;
  folders: FolderItem[];
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {folders.map((folder) => (
        <Link
          key={folder.topic ?? '\u0000unfiled'}
          href={`/courses/${courseId}?topic=${encodeURIComponent(folder.topic ?? '__unfiled__')}`}
          className="cv-card group flex items-center gap-3 p-4 transition-colors hover:border-line-strong"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
            <Folder size={19} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-navy group-hover:text-accent">
              {folder.topic ?? 'Unfiled'}
            </span>
            <span className="text-xs text-faint">
              {folder.count} {folder.count === 1 ? 'item' : 'items'}
            </span>
          </span>
          <FolderOpen size={16} className="shrink-0 text-faint group-hover:text-accent" />
        </Link>
      ))}
    </div>
  );
}
