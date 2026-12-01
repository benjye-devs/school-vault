'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  BadgeCheck,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  FilePlus2,
  MessageSquare,
  Search,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { apiDelete, apiPatch } from '@/lib/client';
import { formatDateTime } from '@/lib/format';
import type { AppNotification, NotificationKind } from '@/lib/types';
import { EmptyState, Notice, Pagination } from '@/components/ui';

const KIND_META: Record<NotificationKind, { icon: LucideIcon; tone: string }> = {
  material_approved: { icon: BadgeCheck, tone: 'bg-ok-soft text-ok' },
  material_rejected: { icon: XCircle, tone: 'bg-danger-soft text-danger' },
  material_new: { icon: FilePlus2, tone: 'bg-accent-soft text-accent-hover' },
  question_answered: { icon: MessageSquare, tone: 'bg-accent-soft text-accent-hover' },
  assignment_new: { icon: CalendarClock, tone: 'bg-warn-soft text-warn' },
  timetable_published: { icon: CalendarDays, tone: 'bg-ok-soft text-ok' },
  request_updated: { icon: ClipboardCheck, tone: 'bg-surface-2 text-muted' },
};

/** Tell the header bell and any live panels that the unread count changed. */
function announceChange(): void {
  window.dispatchEvent(new Event('classvault:notifications'));
}

function hrefFor(unreadOnly: boolean, page: number): string {
  const params = new URLSearchParams();
  if (unreadOnly) params.set('filter', 'unread');
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return query ? `/notifications?${query}` : '/notifications';
}

function NotificationSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      {[0, 1, 2].map((item) => (
        <div key={item} className="cv-card flex animate-pulse gap-3 p-4">
          <div className="h-8 w-8 shrink-0 rounded-lg bg-surface-2" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3 w-1/3 rounded bg-surface-2" />
            <div className="h-3 w-2/3 rounded bg-surface-2" />
            <div className="h-3 w-1/4 rounded bg-surface-2" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A client-owned inbox on top of the server-rendered first page.
 *
 * Filters change the URL through the router, search is instant across the
 * current page, and read/dismiss actions update the UI immediately with a
 * rollback if the server rejects the change.
 */
export function NotificationCenter({
  initialItems,
  initialUnread,
  unreadOnly,
  page,
  pageCount,
}: {
  initialItems: AppNotification[];
  initialUnread: number;
  unreadOnly: boolean;
  page: number;
  pageCount: number;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [items, setItems] = useState(initialItems);
  const [unreadCount, setUnreadCount] = useState(initialUnread);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAll, setBusyAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setItems(initialItems);
    setUnreadCount(initialUnread);
  }, [initialItems, initialUnread, page, unreadOnly]);

  const visibleItems = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((notification) =>
      `${notification.title} ${notification.body}`.toLowerCase().includes(needle));
  }, [items, query]);

  function navigate(nextUnreadOnly: boolean, nextPage: number) {
    setError(null);
    startTransition(() => {
      router.push(hrefFor(nextUnreadOnly, nextPage), { scroll: false });
    });
  }

  async function markRead(notification: AppNotification) {
    if (notification.readAt) return;
    const now = new Date().toISOString();
    setBusyId(notification.id);
    setError(null);
    setItems((current) => current.map((item) =>
      item.id === notification.id ? { ...item, readAt: now } : item));
    setUnreadCount((count) => Math.max(0, count - 1));

    const result = await apiPatch(`/api/notifications/${notification.id}`, { read: true });
    if (!result.ok) {
      setItems((current) => current.map((item) =>
        item.id === notification.id ? { ...item, readAt: null } : item));
      setUnreadCount((count) => count + 1);
      setError(result.error ?? 'Could not update the notification.');
    } else {
      announceChange();
    }
    setBusyId(null);
  }

  async function dismiss(notification: AppNotification) {
    const index = items.findIndex((item) => item.id === notification.id);
    if (index < 0) return;
    const wasUnread = notification.readAt === null;
    setBusyId(notification.id);
    setError(null);
    setItems((current) => current.filter((item) => item.id !== notification.id));
    if (wasUnread) setUnreadCount((count) => Math.max(0, count - 1));

    const result = await apiDelete(`/api/notifications/${notification.id}`);
    if (!result.ok) {
      setItems((current) => {
        const restored = [...current];
        restored.splice(Math.min(index, restored.length), 0, notification);
        return restored;
      });
      if (wasUnread) setUnreadCount((count) => count + 1);
      setError(result.error ?? 'Could not remove the notification.');
    } else {
      announceChange();
    }
    setBusyId(null);
  }

  async function markAll() {
    if (unreadCount === 0) return;
    const previousItems = items;
    const previousUnread = unreadCount;
    const now = new Date().toISOString();
    setBusyAll(true);
    setError(null);
    setUnreadCount(0);
    setItems((current) => unreadOnly
      ? []
      : current.map((item) => item.readAt ? item : { ...item, readAt: now }));

    try {
      const response = await fetch('/api/notifications/read-all', { method: 'POST' });
      if (!response.ok) throw new Error('Could not mark the notifications as read.');
      announceChange();
    } catch (caught) {
      setItems(previousItems);
      setUnreadCount(previousUnread);
      setError(caught instanceof Error ? caught.message : 'Could not mark the notifications as read.');
    } finally {
      setBusyAll(false);
    }
  }

  return (
    <div className="space-y-4" aria-busy={isPending}>
      {error ? (
        <Notice tone="danger" title="Update failed">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="ml-2 font-medium underline"
          >
            Dismiss
          </button>
        </Notice>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <nav aria-label="Filter notifications" className="flex flex-wrap items-center gap-2 text-sm">
          <button
            type="button"
            onClick={() => navigate(false, 1)}
            aria-current={!unreadOnly ? 'page' : undefined}
            className={`rounded-full px-4 py-2 text-sm font-medium transition ${
              !unreadOnly
                ? 'bg-navy text-white'
                : 'border border-line text-muted hover:border-line-strong hover:bg-surface hover:text-navy'
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => navigate(true, 1)}
            aria-current={unreadOnly ? 'page' : undefined}
            className={`rounded-full px-4 py-2 text-sm font-medium transition ${
              unreadOnly
                ? 'bg-navy text-white'
                : 'border border-line text-muted hover:border-line-strong hover:bg-surface hover:text-navy'
            }`}
          >
            Unread{unreadCount > 0 ? ` (${unreadCount})` : ''}
          </button>
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search this page"
              aria-label="Search notifications on this page"
              className="cv-input pl-9"
            />
          </div>
          <button
            type="button"
            onClick={() => void markAll()}
            disabled={busyAll || unreadCount === 0}
            className="cv-btn cv-btn-secondary whitespace-nowrap"
          >
            {busyAll ? 'Marking…' : 'Mark all read'}
          </button>
        </div>
      </div>

      {isPending ? <NotificationSkeleton /> : null}

      {!isPending && visibleItems.length === 0 ? (
        <EmptyState
          icon={<Search size={26} />}
          title={query ? 'No matching notifications' : unreadOnly ? 'No unread notifications' : 'No notifications yet'}
          description={
            query
              ? `Nothing on this page matches “${query}”. Try a different search or clear it.`
              : unreadOnly
                ? "Everything here has been read. Switch to 'All' to see older updates."
                : 'Approvals, new material, answers, assignments, timetables and requests will appear here.'
          }
          action={query ? (
            <button type="button" onClick={() => setQuery('')} className="cv-btn cv-btn-secondary">
              Clear search
            </button>
          ) : undefined}
        />
      ) : null}

      {!isPending && visibleItems.length > 0 ? (
        <ul className="space-y-2">
          {visibleItems.map((notification) => {
            const meta = KIND_META[notification.kind];
            const Icon = meta.icon;
            const unread = notification.readAt === null;
            const busy = busyId === notification.id;

            return (
              <li
                key={notification.id}
                aria-busy={busy}
                className={`cv-card cv-enter rounded-2xl p-4 transition duration-200 sm:p-5 ${
                  unread ? 'border-accent/25 bg-accent-soft/20' : ''
                } ${busy ? 'opacity-70' : ''}`}
              >
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${meta.tone}`}
                  >
                    <Icon size={16} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                      <p className="text-sm font-medium text-navy">
                        {notification.title}
                        {unread ? <span className="sr-only"> (unread)</span> : null}
                      </p>
                      <time dateTime={notification.createdAt} className="text-xs whitespace-nowrap text-faint">
                        {formatDateTime(notification.createdAt)}
                      </time>
                    </div>

                    <p className="mt-1 text-sm text-muted">{notification.body}</p>

                    <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                      {notification.href ? (
                        <Link
                          href={notification.href}
                          onClick={() => void markRead(notification)}
                          className="text-accent transition hover:underline"
                        >
                          View
                        </Link>
                      ) : null}

                      {unread ? (
                        <button
                          type="button"
                          onClick={() => void markRead(notification)}
                          disabled={busy}
                          className="text-muted transition hover:text-navy disabled:opacity-60"
                        >
                          Mark as read
                        </button>
                      ) : (
                        <span className="text-xs text-faint">Read</span>
                      )}

                      <button
                        type="button"
                        onClick={() => void dismiss(notification)}
                        disabled={busy}
                        className="text-faint transition hover:text-danger disabled:opacity-60"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {!isPending && items.length > 0 ? (
        <Pagination
          page={page}
          pageCount={pageCount}
          buildHref={(target) => hrefFor(unreadOnly, target)}
        />
      ) : null}
    </div>
  );
}
