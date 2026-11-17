'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bookmark } from 'lucide-react';
import { apiDelete, apiPost } from '@/lib/client';

/**
 * Optimistic bookmark control for the existing toggle API. The server still
 * checks that the caller may read the material; this component only reflects
 * the result and rolls back if the request fails.
 */
export function BookmarkToggle({
  materialId,
  initialBookmarked = false,
  compact = false,
}: {
  materialId: string;
  initialBookmarked?: boolean;
  compact?: boolean;
}) {
  const router = useRouter();
  const [bookmarked, setBookmarked] = useState(initialBookmarked);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    if (busy) return;
    const next = !bookmarked;
    setBookmarked(next);
    setBusy(true);
    setError(null);

    const result = next
      ? await apiPost<{ bookmarked: boolean }>(`/api/materials/${materialId}/bookmark`, { bookmarked: true })
      : await apiDelete<{ bookmarked: boolean }>(`/api/materials/${materialId}/bookmark`);

    if (!result.ok || result.data?.bookmarked !== next) {
      setBookmarked(!next);
      setError(result.error ?? 'Could not update the bookmark.');
    } else {
      window.dispatchEvent(new Event('classvault:bookmarks'));
      router.refresh();
    }
    setBusy(false);
  }

  const label = bookmarked ? 'Remove bookmark' : 'Bookmark this material';

  if (compact) {
    return (
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy}
        aria-label={label}
        aria-pressed={bookmarked}
        title={error ?? label}
        className={`rounded p-0.5 transition disabled:opacity-60 ${
          error ? 'text-danger' : bookmarked ? 'text-accent' : 'text-faint hover:text-accent'
        }`}
      >
        <Bookmark size={14} className={bookmarked ? 'fill-accent' : ''} />
      </button>
    );
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy}
        aria-pressed={bookmarked}
        className={`cv-btn text-sm ${bookmarked ? 'cv-btn-primary' : 'cv-btn-secondary'}`}
      >
        <Bookmark size={16} className={bookmarked ? 'fill-current' : ''} />
        {busy ? 'Saving…' : bookmarked ? 'Bookmarked' : 'Bookmark'}
      </button>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
