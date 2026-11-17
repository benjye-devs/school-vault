'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bell } from 'lucide-react';

/**
 * The header bell. The server renders the initial count so there is no flash;
 * the client then refreshes it when the route changes, when the tab becomes
 * visible again, and on a slow interval for a page left open all day.
 */
export function NotificationBell({ initialUnread }: { initialUnread: number }) {
  const pathname = usePathname();
  const [unread, setUnread] = useState(initialUnread);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      try {
        const response = await fetch('/api/notifications/count', { cache: 'no-store' });
        if (!response.ok) return;
        const data = (await response.json()) as { unread?: number };
        if (!cancelled && typeof data.unread === 'number') {
          setUnread(data.unread);
        }
      } catch {
        // Offline or the server is restarting: keep the last known count.
      }
    }

    void refresh();

    const timer = window.setInterval(() => void refresh(), 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const onFocus = () => void refresh();

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('classvault:notifications', onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('classvault:notifications', onFocus);
    };
  }, [pathname]);

  const label = unread > 0 ? `Notifications (${unread} unread)` : 'Notifications';

  return (
    <Link
      href="/notifications"
      aria-label={label}
      title={label}
      className="cv-btn cv-btn-ghost relative px-2"
    >
      <Bell size={20} aria-hidden="true" />
      {unread > 0 ? (
        <span
          aria-hidden="true"
          className="absolute -top-1 right-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-white"
        >
          {unread > 99 ? '99+' : unread}
        </span>
      ) : null}
    </Link>
  );
}
