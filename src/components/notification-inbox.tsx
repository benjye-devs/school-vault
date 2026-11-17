'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  BadgeCheck,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  FilePlus2,
  MessageSquare,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { apiDelete, apiPatch } from '@/lib/client';
import { formatDateTime } from '@/lib/format';
import type { AppNotification, NotificationKind } from '@/lib/types';

const KIND_META: Record<NotificationKind, { icon: LucideIcon; tone: string }> = {
  material_approved: { icon: BadgeCheck, tone: 'bg-ok-soft text-ok' },
  material_rejected: { icon: XCircle, tone: 'bg-danger-soft text-danger' },
  material_new: { icon: FilePlus2, tone: 'bg-accent-soft text-accent-hover' },
  question_answered: { icon: MessageSquare, tone: 'bg-accent-soft text-accent-hover' },
  assignment_new: { icon: CalendarClock, tone: 'bg-warn-soft text-warn' },
  timetable_published: { icon: CalendarDays, tone: 'bg-ok-soft text-ok' },
  request_updated: { icon: ClipboardCheck, tone: 'bg-surface-2 text-muted' },
};

/** Tell the header bell that the unread count has changed. */
function announceChange(): void {
  window.dispatchEvent(new Event('classvault:notifications'));
}

export function NotificationList({ notifications }: { notifications: AppNotification[] }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function markRead(notification: AppNotification) {
    if (notification.readAt) return;
    setBusyId(notification.id);
    setError(null);
    const result = await apiPatch(`/api/notifications/${notification.id}`, { read: true });
    setBusyId(null);
    if (!result.ok) {
      setError(result.error ?? 'Could not update the notification.');
      return;
    }
    announceChange();
    router.refresh();
  }

  async function dismiss(notification: AppNotification) {
    setBusyId(notification.id);
    setError(null);
    const result = await apiDelete(`/api/notifications/${notification.id}`);
    setBusyId(null);
    if (!result.ok) {
      setError(result.error ?? 'Could not remove the notification.');
      return;
    }
    announceChange();
    router.refresh();
  }

  /** Reading on the way to a destination: no refresh, the route change wins. */
  function open(notification: AppNotification) {
    if (notification.readAt) return;
    void apiPatch(`/api/notifications/${notification.id}`, { read: true }).then((result) => {
      if (result.ok) announceChange();
    });
  }

  return (
    <div className="space-y-3">
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}

      <ul className="space-y-2">
        {notifications.map((notification) => {
          const meta = KIND_META[notification.kind];
          const Icon = meta.icon;
          const unread = notification.readAt === null;
          const busy = busyId === notification.id;

          return (
            <li
              key={notification.id}
              className={`cv-card p-4 ${unread ? 'border-accent/30 bg-accent-soft/30' : ''}`}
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
                    <time
                      dateTime={notification.createdAt}
                      className="text-xs whitespace-nowrap text-faint"
                    >
                      {formatDateTime(notification.createdAt)}
                    </time>
                  </div>

                  <p className="mt-1 text-sm text-muted">{notification.body}</p>

                  <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                    {notification.href ? (
                      <Link
                        href={notification.href}
                        onClick={() => open(notification)}
                        className="text-accent hover:underline"
                      >
                        View
                      </Link>
                    ) : null}

                    {unread ? (
                      <button
                        type="button"
                        onClick={() => void markRead(notification)}
                        disabled={busy}
                        className="text-muted hover:text-navy disabled:opacity-60"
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
                      className="text-faint hover:text-danger disabled:opacity-60"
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
    </div>
  );
}

export function MarkAllReadButton({ unreadCount }: { unreadCount: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function markAll() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/notifications/read-all', { method: 'POST' });
      if (!response.ok) {
        setError('Could not mark the notifications as read.');
        return;
      }
      announceChange();
      router.refresh();
    } catch {
      setError('Could not mark the notifications as read.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void markAll()}
        disabled={busy || unreadCount === 0}
        className="cv-btn cv-btn-secondary"
      >
        {busy ? 'Marking…' : 'Mark all as read'}
      </button>
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
