'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, BookOpen } from 'lucide-react';
import { getLatestReadingProgress, type ReadingProgress } from '@/lib/reading-progress';

/**
 * "Continue reading" shortcut driven by on-device slide progress.
 * Renders nothing until the student has opened a slide-based material.
 */
export function ContinueReadingCard() {
  const [progress, setProgress] = useState<ReadingProgress | null>(null);

  useEffect(() => {
    setProgress(getLatestReadingProgress());
  }, []);

  if (!progress) return null;

  const percent =
    progress.total > 0 ? Math.min(100, Math.round((progress.page / progress.total) * 100)) : null;
  const position =
    progress.total > 0
      ? `${progress.unit} ${progress.page} of ${progress.total}`
      : `${progress.unit} ${progress.page}`;

  return (
    <Link
      href={`/materials/${progress.materialId}`}
      className="group cv-card flex items-center gap-4 p-4 transition duration-200 hover:-translate-y-0.5 hover:border-accent/25 hover:shadow-md sm:p-5"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
        <BookOpen size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-accent-hover">
          Continue reading
        </span>
        <span className="mt-0.5 block truncate text-[15px] font-semibold text-navy group-hover:text-accent-hover">
          {progress.title}
        </span>
        <span className="mt-1 block text-xs text-muted">{position}</span>
        {percent !== null ? (
          <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
            <span
              className="block h-full rounded-full bg-accent transition-all"
              style={{ width: `${percent}%` }}
            />
          </span>
        ) : null}
      </span>
      <ArrowRight size={18} className="shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:text-accent" />
    </Link>
  );
}
