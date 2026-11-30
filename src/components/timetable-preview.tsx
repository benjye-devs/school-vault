import { ExternalLink } from 'lucide-react';

/**
 * Show a published timetable inside the page.
 *
 * PDFs and pictures render natively. Spreadsheets have no browser reader, so
 * the caller should offer the download link instead.
 */
export function TimetablePreview({
  src,
  kind,
  title,
}: {
  src: string;
  kind: 'pdf' | 'image' | null;
  title: string;
}) {
  if (kind === 'pdf') {
    return (
      <div className="flex flex-col bg-surface-2">
        <div className="flex justify-end border-b border-line px-3 py-1.5">
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
          >
            <ExternalLink size={14} />
            Open in new tab
          </a>
        </div>
        <iframe
          src={`${src}#view=FitH`}
          title={title}
          className="h-[70dvh] w-full bg-surface"
        />
      </div>
    );
  }

  if (kind === 'image') {
    return (
      <div className="flex justify-center bg-surface p-4">
        <img
          src={src}
          alt={title}
          className="max-h-[70dvh] w-auto max-w-full rounded border border-line object-contain"
        />
      </div>
    );
  }

  return null;
}
