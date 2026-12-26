'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BookOpen, CalendarClock, Ellipsis, LayoutDashboard, Sparkles } from 'lucide-react';

/**
 * Thumb-friendly bottom tab bar for small screens.
 *
 * The sidebar drawer remains available for the full navigation (and via the
 * "More" tab); this bar surfaces the five destinations students open most.
 */
export function MobileTabBar({ onMore }: { onMore: () => void }) {
  const pathname = usePathname();

  const tabs = [
    { href: '/dashboard', label: 'Home', icon: LayoutDashboard },
    { href: '/materials', label: 'Materials', icon: BookOpen },
    { href: '/ai-study', label: 'AI Study', icon: Sparkles },
    { href: '/my-timetable', label: 'Timetable', icon: CalendarClock },
  ];

  const isActive = (href: string) =>
    pathname === href || (href !== '/dashboard' && pathname.startsWith(`${href}/`));

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur lg:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="grid grid-cols-5">
        {tabs.map(({ href, label, icon: Icon }) => {
          const active = isActive(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] font-medium transition-colors ${
                active ? 'text-accent' : 'text-muted hover:text-navy'
              }`}
            >
              <Icon size={21} strokeWidth={active ? 2.4 : 2} />
              {label}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={onMore}
          className="flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] font-medium text-muted transition-colors hover:text-navy"
          aria-label="Open full menu"
        >
          <Ellipsis size={21} />
          More
        </button>
      </div>
    </nav>
  );
}
