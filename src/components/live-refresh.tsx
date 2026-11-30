'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';

/**
 * Keeps a server-rendered view current without a full page reload.
 *
 * The server still owns the data and the authorisation checks; this component
 * simply asks the router to re-fetch the current route on a slow interval, when
 * the tab becomes visible again, and when another part of the app announces a
 * mutation. Refreshing is skipped while somebody is typing in a form so a
 * background update never steals focus or replaces a half-finished answer.
 */
export function LiveRefresh({
  intervalMs = 60_000,
  eventNames = [],
  label = 'Live',
}: {
  intervalMs?: number;
  eventNames?: string[];
  label?: string;
}) {
  const router = useRouter();
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const eventKey = eventNames.join('|');

  const refresh = useCallback((force = false) => {
    if (!force && typeof document !== 'undefined') {
      const active = document.activeElement;
      const editing = active instanceof HTMLElement
        && (active.isContentEditable
          || ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName));
      if (editing || document.visibilityState !== 'visible') return;
    }

    setRefreshing(true);
    router.refresh();
    setUpdatedAt(new Date());
    // router.refresh() is fire-and-forget; clear the spinner on the next paint.
    window.setTimeout(() => setRefreshing(false), 400);
  }, [router]);

  useEffect(() => {
    setUpdatedAt(new Date());
    const timer = window.setInterval(() => void refresh(), intervalMs);

    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const onEvent = () => refresh(true);

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    for (const name of eventKey.split('|').filter(Boolean)) {
      window.addEventListener(name, onEvent);
    }

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      for (const name of eventKey.split('|').filter(Boolean)) {
        window.removeEventListener(name, onEvent);
      }
    };
  }, [eventKey, intervalMs, refresh]);

  const updatedLabel = updatedAt
    ? `Updated ${updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : 'Connecting…';

  return (
    <div
      aria-live="polite"
      className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-muted shadow-sm"
    >
      <span className="relative flex h-2 w-2" aria-hidden="true">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-ok opacity-50" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-ok" />
      </span>
      <span className="font-medium text-navy">{label}</span>
      <span className="hidden sm:inline">{updatedLabel}</span>
      <button
        type="button"
        onClick={() => refresh(true)}
        disabled={refreshing}
        aria-label="Refresh data now"
        title="Refresh now"
        className="rounded-full p-0.5 text-faint transition hover:bg-surface hover:text-navy disabled:opacity-50"
      >
        <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />
      </button>
    </div>
  );
}
