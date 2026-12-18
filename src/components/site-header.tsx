import Link from 'next/link';
import { Library, Search } from 'lucide-react';
import type { Actor } from '@/lib/types';
import { AppMenu } from '@/components/app-menu';
import { DesktopPrimaryTabs } from '@/components/primary-tabs';
import { BackButton } from '@/components/back-button';
import { NotificationBell } from '@/components/notification-bell';

export function SiteHeader({
  actor,
  unreadCount = 0,
}: {
  actor: Actor | null;
  unreadCount?: number;
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-canvas/95 backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-3 px-4 sm:px-6">
        {actor ? <BackButton /> : null}
        <Link href={actor ? '/dashboard' : '/login'} className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-navy text-white overflow-hidden">
            {actor?.school?.logoPath ? <img src={actor.school.logoPath} alt="" className="h-8 w-8 object-cover" /> : <Library size={17} />}
          </span>
          <span className="text-[15px] font-semibold tracking-tight text-navy">{actor?.school?.shortName || actor?.school?.name || 'ClassVault'}</span>
        </Link>

        {actor ? (
          <form action="/search" method="get" className="ml-auto hidden max-w-sm flex-1 lg:block">
            <label htmlFor="site-search" className="sr-only">
              Search all academic content
            </label>
            <div className="relative">
              <Search
                size={15}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint"
              />
              <input
                id="site-search"
                name="q"
                type="search"
                placeholder="Search everything…"
                className="cv-input py-1.5 pr-3 pl-8 text-sm"
              />
            </div>
          </form>
        ) : (
          <div className="ml-auto flex items-center gap-2">
            <Link href="/login" className="cv-btn cv-btn-secondary">
              Sign in
            </Link>
            <Link href="/register" className="cv-btn cv-btn-primary">
              Register
            </Link>
          </div>
        )}

        {actor ? (
          <>
            <Link
              href="/search"
              aria-label="Search all academic content"
              title="Search"
              className="cv-btn cv-btn-ghost ml-auto px-2 lg:hidden"
            >
              <Search size={20} />
            </Link>

            <NotificationBell initialUnread={unreadCount} />

            <AppMenu actor={actor} />
          </>
        ) : null}
      </div>
      {actor ? <DesktopPrimaryTabs /> : null}
    </header>
  );
}
