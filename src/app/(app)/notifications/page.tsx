import type { Metadata } from 'next';
import Link from 'next/link';
import { BellOff } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import {
  countUnreadNotifications,
  listNotifications,
} from '@/server/services/notifications';
import { EmptyState, PageHeader, Pagination } from '@/components/ui';
import { MarkAllReadButton, NotificationList } from '@/components/notification-inbox';

export const metadata: Metadata = { title: 'Notifications' };

interface SearchParams {
  page?: string;
  filter?: string;
}

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const actor = await requirePageActor();
  const params = await searchParams;

  const page = Number.parseInt(params.page ?? '1', 10) || 1;
  const unreadOnly = params.filter === 'unread';

  const [notifications, unread] = await Promise.all([
    listNotifications(actor, { page, pageSize: 20, unreadOnly }),
    countUnreadNotifications(actor),
  ]);

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    if (unreadOnly) query.set('filter', 'unread');
    query.set('page', String(target));
    return `/notifications?${query.toString()}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description={
          unread === 0
            ? "You're all caught up."
            : `${unread} unread notification${unread === 1 ? '' : 's'}.`
        }
        actions={<MarkAllReadButton unreadCount={unread} />}
      />

      <nav
        aria-label="Filter notifications"
        className="flex flex-wrap items-center gap-2 text-sm"
      >
        <Link
          href="/notifications"
          aria-current={!unreadOnly ? 'page' : undefined}
          className={`rounded-md px-3 py-1.5 ${
            !unreadOnly
              ? 'bg-navy text-white'
              : 'border border-line-strong text-navy hover:bg-surface'
          }`}
        >
          All
        </Link>
        <Link
          href="/notifications?filter=unread"
          aria-current={unreadOnly ? 'page' : undefined}
          className={`rounded-md px-3 py-1.5 ${
            unreadOnly
              ? 'bg-navy text-white'
              : 'border border-line-strong text-navy hover:bg-surface'
          }`}
        >
          Unread{unread > 0 ? ` (${unread})` : ''}
        </Link>
      </nav>

      {notifications.items.length === 0 ? (
        <EmptyState
          icon={<BellOff size={28} />}
          title={unreadOnly ? 'No unread notifications' : 'No notifications yet'}
          description={
            unreadOnly
              ? "Everything here has been read. Switch to 'All' to see older updates."
              : 'Approvals, new material, answers, assignments, timetables and requests will appear here.'
          }
        />
      ) : (
        <>
          <NotificationList notifications={notifications.items} />
          <Pagination
            page={notifications.page}
            pageCount={notifications.pageCount}
            buildHref={buildHref}
          />
        </>
      )}
    </div>
  );
}
