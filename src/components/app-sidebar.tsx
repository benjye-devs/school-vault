'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ROLE_NAV } from '@/lib/navigation';
import type { Role } from '@/lib/types';

/**
 * The role-aware sidebar.
 *
 * Only the sections the signed-in role may use are rendered. This is a
 * convenience, not a control: every page checks the role again on the server.
 */
export function AppSidebar({ role }: { role: Role }) {
  const pathname = usePathname();
  const sections = ROLE_NAV[role];

  return (
    <nav
      aria-label="Main navigation"
      className="hidden w-60 shrink-0 lg:block"
    >
      <div className="sticky top-20 space-y-6">
        {sections.map((section) => (
          <div key={section.title}>
            <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
              {section.title}
            </p>
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const active =
                  pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={`block rounded-md px-3 py-1.5 text-sm transition-colors ${
                        active
                          ? 'bg-accent-soft font-medium text-accent-hover'
                          : 'text-muted hover:bg-surface hover:text-navy'
                      }`}
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
