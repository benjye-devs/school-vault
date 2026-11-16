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
      className="hidden w-60 shrink-0 rounded-2xl bg-[#14233f] p-3 text-white shadow-sm lg:block"
    >
      <div className="sticky top-20 space-y-6">
        {sections.map((section) => (
          <div key={section.title}>
            <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
              {section.title}
            </p>
            <ul className="space-y-1">
              {section.items.map((item) => {
                const active =
                  pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      title={item.description}
                      className={`block rounded-lg border-l-2 px-3 py-2 text-sm transition-colors ${
                        active
                          ? 'border-blue-300 bg-white/10 font-medium text-white'
                          : 'border-transparent text-slate-300 hover:bg-white/10 hover:text-white'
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
