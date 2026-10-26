import Link from 'next/link';
import { Library, Search } from 'lucide-react';
import type { Actor } from '@/lib/types';
import { roleLabel } from '@/lib/format';
import { MobileNav } from '@/components/mobile-nav';
import { SignOutButton } from '@/components/sign-out-button';
import { BackButton } from '@/components/back-button';

export function SiteHeader({ actor }: { actor: Actor | null }) {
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

            <Link
              href="/account"
              className="hidden items-center gap-2 rounded-md px-2 py-1 hover:bg-surface lg:flex"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent-hover">
                {(actor.displayName ?? actor.indexNumber).slice(0, 1).toUpperCase()}
              </span>
              <span className="text-left leading-tight">
                <span className="block text-xs font-medium text-navy">
                  {actor.displayName ?? actor.indexNumber}
                </span>
                <span className="block text-[11px] text-faint">{roleLabel(actor.role)}</span>
              </span>
            </Link>
            <div className="hidden lg:block">
              <SignOutButton />
            </div>
            <MobileNav role={actor.role} />
          </>
        ) : null}
      </div>
    </header>
  );
}
