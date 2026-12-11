'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Bell,
  BookOpen,
  CalendarCheck,
  FileStack,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  Users,
  Workflow,
} from 'lucide-react';

const items = [
  { href: '/admin', label: 'Overview', icon: LayoutDashboard, exact: true },
  { href: '/admin/users', label: 'Users', icon: Users, exact: false },
  { href: '/admin/academic', label: 'Academic', icon: BookOpen, exact: false },
  { href: '/admin/attendance', label: 'Attendance', icon: CalendarCheck, exact: false },
  { href: '/admin/announcements', label: 'Announcements', icon: Bell, exact: false },
  { href: '/admin/content', label: 'Content & Storage', icon: FileStack, exact: false },
  { href: '/admin/integrations', label: 'AI & Integrations', icon: Workflow, exact: false },
  { href: '/admin/security', label: 'Security & Audit', icon: ShieldCheck, exact: false },
  { href: '/admin/settings', label: 'Settings', icon: Settings, exact: false },
] as const;

function isActive(pathname: string, href: string, exact?: boolean): boolean {
  if (exact) return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminControlCentreNav() {
  const pathname = usePathname();

  return (
    <div className="cv-card overflow-hidden">
      <div className="border-b border-line px-4 py-3 sm:px-5">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-faint">Admin control centre</p>
        <p className="mt-1 text-sm text-muted">Manage users, academics, attendance, content, integrations, and platform settings.</p>
      </div>
      <nav aria-label="Admin sections" className="overflow-x-auto">
        <ul className="flex min-w-max gap-1 p-2 sm:min-w-0 sm:flex-wrap">
          {items.map((item) => {
            const active = isActive(pathname, item.href, item.exact);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition ${
                    active
                      ? 'bg-accent-soft text-accent-hover ring-1 ring-inset ring-accent/15'
                      : 'text-muted hover:bg-surface-2/70 hover:text-navy'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
