import type { Metadata } from 'next';
import { requirePageActor } from '@/server/auth/guards';
import {
  countUnreadNotifications,
  listNotifications,
} from '@/server/services/notifications';
import { PageHeader } from '@/components/ui';
import { NotificationCenter } from '@/components/notification-inbox';
import { LiveRefresh } from '@/components/live-refresh';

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

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <LiveRefresh
          intervalMs={45_000}
          eventNames={['classvault:notifications']}
          label="Inbox live"
        />
      </div>

      <PageHeader
        title="Notifications"
        description={
          unread === 0
            ? "You're all caught up."
            : `${unread} unread notification${unread === 1 ? '' : 's'}.`
        }
      />

      <NotificationCenter
        initialItems={notifications.items}
        initialUnread={unread}
        unreadOnly={unreadOnly}
        page={notifications.page}
        pageCount={notifications.pageCount}
      />
    </div>
  );
}
