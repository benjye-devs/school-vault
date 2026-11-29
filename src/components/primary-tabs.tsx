'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bookmark, CalendarCheck, GraduationCap, Home, UserRound, type LucideIcon } from 'lucide-react';
import { isPrimaryTabActive, PRIMARY_NAV, type PrimaryNavIcon } from '@/lib/navigation';

const ICONS: Record<PrimaryNavIcon, LucideIcon> = {
  home: Home,
  courses: GraduationCap,
  attendance: CalendarCheck,
  saved: Bookmark,
  profile: UserRound,
};

/** Horizontal primary navigation for desktop screens. */
export function DesktopPrimaryTabs() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Primary navigation"
      className="hidden h-12 items-center border-t border-line px-4 sm:px-6 lg:flex"
    >
      <div className="mx-auto flex w-full max-w-7xl items-center gap-1">
        {PRIMARY_NAV.map((item) => {
          const active = isPrimaryTabActive(pathname, item.href);
          const Icon = ICONS[item.icon];

          return (
            <Link
              key={item.href}
              href={item.href}
              title={item.description}
              aria-current={active ? 'page' : undefined}
              className={`relative flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors ${
                active
                  ? 'bg-accent-soft text-accent-hover'
                  : 'text-muted hover:bg-surface hover:text-navy'
              }`}
            >
              <Icon size={17} aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** Fixed bottom navigation for phone and tablet screens. */
export function MobileBottomNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-canvas/95 pb-[max(0.35rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden"
    >
      <div className="mx-auto grid max-w-md grid-cols-5 gap-0.5 px-2 pt-1.5">
        {PRIMARY_NAV.map((item) => {
          const active = isPrimaryTabActive(pathname, item.href);
          const Icon = ICONS[item.icon];

          return (
            <Link
              key={item.href}
              href={item.href}
              title={item.description}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-lg px-1 py-1 text-[11px] font-medium leading-none transition-colors ${
                active ? 'bg-accent-soft text-accent-hover' : 'text-muted hover:bg-surface hover:text-navy'
              }`}
            >
              <Icon size={20} strokeWidth={active ? 2.25 : 1.9} aria-hidden="true" />
              <span>{item.label}</span>
              <span
                aria-hidden="true"
                className={`h-0.5 w-5 rounded-full transition-colors ${
                  active ? 'bg-accent' : 'bg-transparent'
                }`}
              />
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
