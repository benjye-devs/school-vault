'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ROLE_NAV } from '@/lib/navigation';
import type { Role } from '@/lib/types';
import { Menu, X } from 'lucide-react';

/** The mobile navigation drawer. */
export function MobileNav({ role }: { role: Role }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const sections = ROLE_NAV[role];

  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  return (
    <div className="md:hidden">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="cv-btn cv-btn-ghost -mr-2 px-2"
        aria-expanded={open}
        aria-controls="mobile-nav"
        aria-label={open ? 'Close menu' : 'Open menu'}
      >
        {open ? <X size={20} /> : <Menu size={20} />}
      </button>

      {open ? (
        <div
          id="mobile-nav"
          className="fixed inset-x-0 top-16 z-40 max-h-[calc(100vh-4rem)] overflow-y-auto border-b border-line bg-canvas px-4 pb-6 pt-4 shadow-lg"
        >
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
                      className="block rounded-md px-2 py-2 text-sm text-navy hover:bg-surface"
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
