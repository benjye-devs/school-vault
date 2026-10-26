'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ROLE_NAV } from '@/lib/navigation';
import type { Role } from '@/lib/types';
import { Menu, Search, X } from 'lucide-react';

/** The mobile navigation drawer. */
export function MobileNav({ role }: { role: Role }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const sections = ROLE_NAV[role];

  // Close the drawer whenever the route changes, including browser back/forward.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="cv-btn cv-btn-ghost -mr-2 min-h-10 px-2"
        aria-expanded={open}
        aria-controls="mobile-nav"
        aria-label={open ? 'Close menu' : 'Open menu'}
      >
        {open ? <X size={20} /> : <Menu size={20} />}
      </button>

      {open ? (
        <div
          id="mobile-nav"
          className="fixed inset-x-0 top-16 z-40 max-h-[calc(100dvh-4rem)] overflow-y-auto border-b border-line bg-canvas px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-lg"
        >
          <form action="/search" method="get" className="mb-5" onSubmit={() => setOpen(false)}>
            <label htmlFor="mobile-search" className="sr-only">
              Search all academic content
            </label>
            <div className="relative">
              <Search
                size={16}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint"
              />
              <input
                id="mobile-search"
                name="q"
                type="search"
                placeholder="Search everything…"
                className="cv-input pr-3 pl-9"
              />
            </div>
          </form>

          {sections.map((section) => (
            <div key={section.title} className="mb-5">
              <p className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
                {section.title}
              </p>
              <ul className="space-y-0.5">
                {section.items.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setOpen(false)}
                      className="block rounded-md px-2 py-2.5 text-sm text-navy hover:bg-surface"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          <button type="button" onClick={signOut} className="cv-btn cv-btn-secondary w-full">
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}
