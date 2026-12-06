'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  BookOpen,
  Bookmark,
  Brain,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileClock,
  FileStack,
  FolderUp,
  GraduationCap,
  LayoutDashboard,
  Library,
  LifeBuoy,
  LogOut,
  Menu,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Actor, Role } from '@/lib/types';
import { roleLabel } from '@/lib/format';
import { NotificationBell } from '@/components/notification-bell';

interface NavEntry {
  href: string;
  label: string;
  icon: LucideIcon;
  description: string;
}

interface NavGroup {
  title: string;
  items: NavEntry[];
}

function buildGroups(role: Role): NavGroup[] {
  const groups: NavGroup[] = [
    {
      title: 'Overview',
      items: [
        { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, description: 'Your academic workspace' },
      ],
    },
    {
      title: 'Academics',
      items: [
        { href: '/courses', label: 'My Courses', icon: GraduationCap, description: 'Courses in your scope' },
        { href: '/materials', label: 'Course Materials', icon: BookOpen, description: 'Browse learning resources' },
        { href: '/assignments', label: 'Assignments', icon: ClipboardList, description: 'Notices and deadlines' },
        { href: '/ai-study', label: 'AI Study', icon: Sparkles, description: 'Your personal study space' },
      ],
    },
    {
      title: 'Classroom',
      items: [
        { href: '/attendance', label: 'Attendance', icon: CalendarCheck, description: 'Sessions and records' },
        { href: '/my-timetable', label: 'My Timetable', icon: CalendarClock, description: 'Your weekly schedule' },
        { href: '/timetable/published', label: 'Published Timetable', icon: CalendarDays, description: 'Official class schedule' },
      ],
    },
    {
      title: 'Personal',
      items: [
        { href: '/notifications', label: 'Notifications', icon: Bell, description: 'Updates and alerts' },
        { href: '/bookmarks', label: 'Saved Materials', icon: Bookmark, description: 'Bookmarked materials' },
        { href: '/account', label: 'My Profile', icon: UserRound, description: 'Account and settings' },
        { href: '/help', label: 'Help & Support', icon: LifeBuoy, description: 'Get help' },
        { href: '/privacy', label: 'Privacy & Security', icon: ShieldCheck, description: 'Privacy information' },
      ],
    },
  ];

  const contribute: NavEntry[] = [];
  if (role === 'course_rep' || role === 'admin') {
    contribute.push(
      { href: '/upload', label: 'Upload Material', icon: FolderUp, description: 'Add course resources' },
      { href: '/submissions', label: 'My Submissions', icon: FileStack, description: 'Track uploads' },
      { href: '/assignments/manage', label: 'Manage Assignments', icon: ClipboardList, description: 'Set course work' },
    );
  }
  contribute.push({ href: '/requests', label: role === 'student' ? 'Request Material' : 'Requests', icon: FileClock, description: 'Material requests' });
  if (contribute.length > 0) {
    groups.splice(3, 0, { title: 'Contribute', items: contribute });
  }

  if (role === 'admin') {
    groups.push({
      title: 'Administration',
      items: [
        { href: '/admin', label: 'Admin Overview', icon: ShieldCheck, description: 'Platform overview' },
        { href: '/admin/registrations', label: 'Registrations', icon: Users, description: 'Approve accounts' },
        { href: '/admin/students', label: 'Students', icon: Users, description: 'Approved index numbers' },
        { href: '/admin/courses', label: 'Courses', icon: GraduationCap, description: 'Manage courses' },
        { href: '/admin/uploads', label: 'Review Uploads', icon: FileStack, description: 'Moderate submissions' },
        { href: '/admin/representatives', label: 'Representatives', icon: UserRound, description: 'Assign reps' },
        { href: '/admin/materials', label: 'Materials', icon: BookOpen, description: 'All library materials' },
        { href: '/admin/requests', label: 'Manage Requests', icon: FileClock, description: 'Student requests' },
        { href: '/admin/password-resets', label: 'Password Resets', icon: Settings, description: 'Account recovery' },
        { href: '/admin/audit-logs', label: 'Activity Log', icon: ShieldCheck, description: 'Audit trail' },
        { href: '/admin/settings', label: 'Settings', icon: Settings, description: 'Site options' },
      ],
    });
  }

  // Course reps get analytics link in classroom or academics - keep existing route
  if (role === 'course_rep') {
    const classroom = groups.find((g) => g.title === 'Classroom');
    classroom?.items.splice(1, 0, { href: '/attendance/analytics', label: 'Attendance Analytics', icon: CalendarCheck, description: 'Course trends' });
  }
  if (role === 'admin') {
    const classroom = groups.find((g) => g.title === 'Classroom');
    classroom?.items.splice(1, 0, { href: '/attendance/analytics', label: 'Attendance Analytics', icon: CalendarCheck, description: 'Reports and trends' });
  }

  return groups;
}

function isActive(pathname: string, href: string) {
  if (href === '/admin' || href === '/timetable') return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavLink({
  item,
  collapsed,
  dark,
  onNavigate,
}: {
  item: NavEntry;
  collapsed: boolean;
  dark: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const active = isActive(pathname, item.href);
  const Icon = item.icon;
  const base = dark
    ? active
      ? 'bg-white/12 text-white'
      : 'text-white/72 hover:bg-white/10 hover:text-white'
    : active
      ? 'bg-accent-soft text-accent-hover'
      : 'text-muted hover:bg-surface-2/60 hover:text-navy';
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      title={collapsed ? item.label : item.description}
      aria-current={active ? 'page' : undefined}
      className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${base} ${collapsed ? 'justify-center px-2' : ''}`}
    >
      <Icon size={19} strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" className="shrink-0" />
      {!collapsed ? <span className="truncate">{item.label}</span> : <span className="sr-only">{item.label}</span>}
    </Link>
  );
}

export function AppSidebar({
  actor,
  mobileOpen,
  onMobileClose,
  collapsed,
  onCollapsedChange,
}: {
  actor: Actor;
  mobileOpen: boolean;
  onMobileClose: () => void;
  collapsed: boolean;
  onCollapsedChange: (v: boolean) => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const groups = buildGroups(actor.role);

  useEffect(() => {
    onMobileClose();
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onMobileClose();
    }
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [mobileOpen, onMobileClose]);

  async function signOut() {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.push('/login');
      router.refresh();
    }
  }

  const sidebarContent = (mobile: boolean) => {
    const dark = mobile;
    return (
      <div className={`flex h-full flex-col ${dark ? 'bg-navy text-white' : 'bg-surface'}`}>
        <div className={`flex h-16 items-center gap-3 border-b px-4 ${dark ? 'border-white/10' : 'border-line'} ${collapsed && !mobile ? 'justify-center px-2' : ''}`}>
          <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5" onClick={mobile ? onMobileClose : undefined}>
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl shadow-sm ${dark ? 'bg-white/12 text-white' : 'bg-navy text-white'}`}>
              <Library size={18} />
            </span>
            {(!collapsed || mobile) ? (
              <span className={`truncate text-[15px] font-semibold tracking-tight ${dark ? 'text-white' : 'text-navy'}`}>ClassVault</span>
            ) : null}
          </Link>
          {mobile ? (
            <button type="button" onClick={onMobileClose} className="ml-auto inline-flex rounded-lg p-2 text-white/70 hover:bg-white/10 hover:text-white" aria-label="Close menu">
              <X size={20} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onCollapsedChange(!collapsed)}
              className={`cv-btn cv-btn-ghost hidden px-2 lg:inline-flex ${collapsed ? 'ml-0' : 'ml-auto'}`}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
            </button>
          )}
        </div>

        <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-4">
          <div className="space-y-5">
            {groups.map((group) => (
              <div key={group.title}>
                {(!collapsed || mobile) ? (
                  <p className={`px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] ${dark ? 'text-white/45' : 'text-faint'}`}>
                    {group.title}
                  </p>
                ) : <div className="pb-2" />}
                <ul className="space-y-0.5">
                  {group.items.map((item) => (
                    <li key={item.href}>
                      <NavLink item={item} collapsed={collapsed && !mobile} dark={dark} onNavigate={mobile ? onMobileClose : undefined} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </nav>

        <div className={`border-t p-3 ${dark ? 'border-white/10' : 'border-line'} ${collapsed && !mobile ? 'px-2' : ''}`}>
          <Link
            href="/account"
            onClick={mobile ? onMobileClose : undefined}
            className={`flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors ${dark ? 'hover:bg-white/10' : 'hover:bg-surface-2/60'} ${collapsed && !mobile ? 'justify-center px-2' : ''}`}
            title={actor.displayName ?? actor.indexNumber}
          >
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${dark ? 'bg-white/12 text-white' : 'bg-accent-soft text-accent-hover'}`}>
              {(actor.displayName ?? actor.indexNumber).slice(0, 1).toUpperCase()}
            </span>
            {(!collapsed || mobile) ? (
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-sm font-medium ${dark ? 'text-white' : 'text-navy'}`}>{actor.displayName ?? actor.indexNumber}</span>
                <span className={`block truncate text-xs ${dark ? 'text-white/55' : 'text-muted'}`}>{roleLabel(actor.role)}</span>
              </span>
            ) : null}
          </Link>
          <button
            type="button"
            onClick={signOut}
            className={`mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${dark ? 'text-white/75 hover:bg-white/10 hover:text-white' : 'text-muted hover:bg-danger-soft hover:text-danger'} ${collapsed && !mobile ? 'justify-center px-2' : ''}`}
            title="Sign out"
          >
            <LogOut size={18} aria-hidden="true" className="shrink-0" />
            {(!collapsed || mobile) ? <span>Sign out</span> : <span className="sr-only">Sign out</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={`hidden shrink-0 border-r border-line bg-surface/80 backdrop-blur-sm lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col ${
          collapsed ? 'lg:w-[76px]' : 'lg:w-[268px]'
        } transition-[width] duration-200 ease-out motion-reduce:transition-none`}
      >
        {sidebarContent(false)}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div className="absolute inset-0 bg-navy/35 backdrop-blur-[2px]" onClick={onMobileClose} aria-hidden="true" />
          <aside className="absolute inset-y-0 left-0 w-[min(320px,88vw)] bg-surface shadow-2xl">
            {sidebarContent(true)}
          </aside>
        </div>
      ) : null}
    </>
  );
}

export function MobileHeader({
  onMenuOpen,
  unreadCount,
}: {
  onMenuOpen: () => void;
  unreadCount: number;
}) {
  return (
    <header className="sticky top-0 z-40 flex h-16 items-center gap-3 border-b border-line bg-canvas/95 px-4 backdrop-blur lg:hidden">
      <button type="button" onClick={onMenuOpen} className="cv-btn cv-btn-ghost -ml-1 px-2" aria-label="Open menu">
        <Menu size={22} />
      </button>
      <Link href="/dashboard" className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-navy text-white">
          <Library size={16} />
        </span>
        <span className="text-[15px] font-semibold tracking-tight text-navy">ClassVault</span>
      </Link>
      <div className="ml-auto flex items-center gap-1">
        <Link href="/search" className="cv-btn cv-btn-ghost px-2" aria-label="Search">
          <Search size={20} />
        </Link>
        <NotificationBell initialUnread={unreadCount} />
        <Link href="/account" className="ml-1 flex h-9 w-9 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent-hover" aria-label="My profile">
          <UserRound size={18} />
        </Link>
      </div>
    </header>
  );
}

export function DesktopTopbar({
  actor,
  unreadCount,
}: {
  actor: Actor;
  unreadCount: number;
}) {
  return (
    <header className="sticky top-0 z-30 hidden h-16 items-center gap-4 border-b border-line bg-canvas/95 px-6 backdrop-blur lg:flex xl:px-8">
      <form action="/search" method="get" className="w-full max-w-md">
        <label htmlFor="topbar-search" className="sr-only">Search all academic content</label>
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          <input
            id="topbar-search"
            name="q"
            type="search"
            placeholder="Search courses, materials, assignments..."
            className="cv-input py-2 pl-9 pr-3 text-sm"
          />
        </div>
      </form>
      <div className="ml-auto flex items-center gap-2">
        <NotificationBell initialUnread={unreadCount} />
        <Link href="/account" className="flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-surface-2/60" title={actor.displayName ?? actor.indexNumber}>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent-hover">
            {(actor.displayName ?? actor.indexNumber).slice(0, 1).toUpperCase()}
          </span>
          <span className="hidden max-w-[140px] truncate text-sm font-medium text-navy xl:block">
            {actor.displayName ?? actor.indexNumber}
          </span>
        </Link>
      </div>
    </header>
  );
}
