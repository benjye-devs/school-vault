'use client';

import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Maximize2, Minimize2 } from 'lucide-react';
import { PptxReader } from './pptx-reader';
import { SlideReader } from './slide-reader';
import { saveReadingProgress } from '@/lib/reading-progress';

export type ReaderKind = 'pdf' | 'image' | 'video' | 'slides' | 'document';

/**
 * Read a material inside the page, without downloading it.
 *
 * PDFs, pictures and videos are shown by the browser itself from the
 * authorised file route; presentations are drawn with their real layout by
 * {@link PptxReader}; word-processing documents are shown as text by
 * {@link SlideReader}.
 */
export function MaterialReader({
  materialId,
  kind,
  title,
}: {
  materialId: string;
  kind: ReaderKind;
  title: string;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);

  const fileUrl = `/api/materials/${materialId}/file?disposition=inline`;

  // Remember non-slide materials as "last opened" for Continue Reading.
  // (Slide readers save precise slide positions themselves.)
  useEffect(() => {
    if (kind !== 'slides' && kind !== 'document') {
      saveReadingProgress({ materialId, title, page: 1, total: 0, unit: 'Page' });
    }
  }, [kind, materialId, title]);

  useEffect(() => {
    function onChange() {
      setFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  async function toggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await frameRef.current?.requestFullscreen?.();
  }

  if (kind === 'slides') {
    return <PptxReader materialId={materialId} title={title} />;
  }

  if (kind === 'document') {
    return <SlideReader materialId={materialId} title={title} />;
  }

  const toolbar = (
    <div className="flex flex-wrap items-center justify-end gap-2 border-b border-line px-3 py-1.5">
      <a
        href={fileUrl}
        target="_blank"
        rel="noreferrer"
        className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
      >
        <ExternalLink size={14} />
        Open in new tab
      </a>
      <button
        type="button"
        className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
        onClick={toggleFullscreen}
      >
        {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        {fullscreen ? 'Exit full screen' : 'Full screen'}
      </button>
    </div>
  );

  // The video element streams through the authorised route, which redirects to
  // a signed storage URL. Seeking works because the browser asks for byte
  // ranges against that same URL.
  if (kind === 'video') {
    return (
      <div ref={frameRef} className="flex flex-col bg-black">
        {toolbar}
        <video
          src={fileUrl}
          controls
          playsInline
          preload="metadata"
          className="max-h-[78dvh] w-full bg-black"
        >
          Your browser cannot play this video. Use the download button instead.
        </video>
      </div>
    );
  }

  return (
    <div ref={frameRef} className="flex flex-col bg-surface-2">
      {toolbar}

      {kind === 'pdf' ? (
        <iframe
          src={`${fileUrl}#view=FitH`}
          title={title}
          className="h-[78dvh] w-full bg-surface"
        />
      ) : (
        <div className="flex justify-center bg-surface p-4">
          <img
            src={fileUrl}
            alt={title}
            className="max-h-[78dvh] w-auto max-w-full rounded border border-line object-contain"
          />
        </div>
      )}
    </div>
  );
}
