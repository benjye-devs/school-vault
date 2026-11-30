'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LifeBuoy, LogOut, Menu, Search, Settings, ShieldCheck, X } from 'lucide-react';
import { PRIMARY_NAV_HREFS, ROLE_NAV } from '@/lib/navigation';
import { roleLabel } from '@/lib/format';
import type { Actor } from '@/lib/types';

const ACCOUNT_LINKS = [
  { href: '/account#settings', label: 'Settings', icon: Settings },
  { href: '/help', label: 'Help and Support', icon: LifeBuoy },
  { href: '/privacy', label: 'Privacy and Security', icon: ShieldCheck },
];

/** Shared hamburger menu: role links, account links, search, and sign out. */
export function AppMenu({ actor }: { actor: Actor }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  const sections = ROLE_NAV[actor.role]
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !PRIMARY_NAV_HREFS.has(item.href)),
    }))
    .filter((section) => section.items.length > 0);

  // Close the drawer whenever the route changes, including browser back/forward.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  async function signOut() {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.push('/login');
      router.refresh();
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="cv-btn cv-btn-ghost min-h-10 px-2"
        aria-expanded={open}
        aria-controls="app-menu"
        aria-label={open ? 'Close menu' : 'Open menu'}
      >
        {open ? <X size={20} /> : <Menu size={20} />}
      </button>

      {open ? (
        <div
          id="app-menu"
          className="fixed inset-x-0 top-16 z-50 max-h-[calc(100dvh-4rem)] overflow-y-auto border-b border-white/10 bg-[var(--color-navy)] px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-white shadow-xl lg:top-28 lg:max-h-[calc(100dvh-7rem)]"
        >
          <Link
            href="/account"
            onClick={() => setOpen(false)}
            className="mb-4 flex items-center gap-3 rounded-lg border border-white/10 bg-white/5 p-3"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-sm font-semibold text-white">
              {(actor.displayName ?? actor.indexNumber).slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-white">
                {actor.displayName ?? actor.indexNumber}
              </span>
              <span className="block text-xs text-white/65">{roleLabel(actor.role)}</span>
            </span>
          </Link>

          <form action="/search" method="get" className="mb-5" onSubmit={() => setOpen(false)}>
            <label htmlFor="app-menu-search" className="sr-only">
              Search all academic content
            </label>
            <div className="relative">
              <Search
                size={16}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint"
              />
              <input
                id="app-menu-search"
                name="q"
                type="search"
                placeholder="Search everything…"
                className="cv-input pr-3 pl-9"
              />
            </div>
          </form>

          {sections.map((section) => (
            <div key={section.title} className="mb-5">
              <p className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/50">
                {section.title}
              </p>
              <ul className="space-y-0.5">
                {section.items.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setOpen(false)}
                      title={item.description}
                      aria-current={pathname === item.href ? 'page' : undefined}
                      className={`block rounded-lg px-2 py-2.5 text-sm transition-colors ${
                        pathname === item.href
                          ? 'bg-white/10 font-medium text-white'
                          : 'text-white/80 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          <div className="mb-5">
            <p className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/50">
              Account
            </p>
            <ul className="space-y-0.5">
              {ACCOUNT_LINKS.map(({ href, label, icon: Icon }) => {
                const linkPath = href.split('#')[0];
                const active = pathname === linkPath;
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? 'page' : undefined}
                      className={`flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm transition-colors ${
                        active
                          ? 'bg-white/10 font-medium text-white'
                          : 'text-white/80 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <Icon size={16} aria-hidden="true" />
                      <span>{label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>

          <button
            type="button"
            onClick={signOut}
            className="cv-btn cv-btn-secondary w-full gap-2 border-white/20 bg-transparent text-white hover:border-white/30 hover:bg-white/10 hover:text-white"
          >
            <LogOut size={16} aria-hidden="true" />
            Logout
          </button>
        </div>
      ) : null}
    </div>
  );
}
