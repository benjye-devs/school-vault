import Link from 'next/link';
import { ChevronDown, Library, Search } from 'lucide-react';
import type { Actor } from '@/lib/types';
import { roleLabel } from '@/lib/format';
import { MobileNav } from '@/components/mobile-nav';
import { SignOutButton } from '@/components/sign-out-button';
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
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-navy text-white">
            <Library size={17} />
          </span>
          <span className="text-[15px] font-semibold tracking-tight text-navy">ClassVault</span>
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

            <details className="relative hidden lg:block">
              <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-surface [&::-webkit-details-marker]:hidden">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent-hover">
                  {(actor.displayName ?? actor.indexNumber).slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-36 text-left leading-tight">
                  <span className="block truncate text-xs font-medium text-navy">
                    {actor.displayName ?? actor.indexNumber}
                  </span>
                  <span className="block text-[11px] text-faint">{roleLabel(actor.role)}</span>
                </span>
                <ChevronDown size={14} className="text-faint" />
              </summary>
              <div className="absolute right-0 z-50 mt-2 w-56 rounded-xl border border-line bg-white p-2 shadow-lg">
                <p className="px-3 py-2 text-xs text-faint">{roleLabel(actor.role)} account</p>
                <Link href="/account" className="block rounded-lg px-3 py-2 text-sm text-navy hover:bg-surface">
                  Profile and settings
                </Link>
                <div className="border-t border-line pt-2">
                  <SignOutButton />
                </div>
              </div>
            </details>
            <MobileNav actor={actor} />
          </>
        ) : null}
      </div>
    </header>
  );
}
