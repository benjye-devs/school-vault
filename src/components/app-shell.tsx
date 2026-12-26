'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Actor } from '@/lib/types';
import { AppSidebar, DesktopTopbar, MobileHeader } from '@/components/app-sidebar';
import { MobileTabBar } from '@/components/mobile-tab-bar';

const COLLAPSED_KEY = 'cv-sidebar-collapsed';

export function AppShell({
  actor,
  unreadCount,
  brandColor,
  children,
}: {
  actor: Actor;
  unreadCount: number;
  /** Per-school accent colour (hex). Null = ClassVault forest-green default. */
  brandColor?: string | null;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      const v = window.localStorage.getItem(COLLAPSED_KEY);
      if (v === '1') setCollapsed(true);
    } catch {
      // ignore
    }
  }, []);

  const handleCollapsed = useCallback((v: boolean) => {
    setCollapsed(v);
    try {
      window.localStorage.setItem(COLLAPSED_KEY, v ? '1' : '0');
    } catch {
      // ignore
    }
  }, []);

  const closeMobile = useCallback(() => setMobileOpen(false), []);

  const brandStyle =
    brandColor && /^#[0-9a-fA-F]{6}$/.test(brandColor)
      ? ({
          '--color-accent': brandColor,
          '--color-accent-hover': `color-mix(in srgb, ${brandColor} 82%, #000000)`,
          '--color-accent-soft': `color-mix(in srgb, ${brandColor} 13%, var(--color-surface))`,
        } as React.CSSProperties)
      : undefined;

  return (
    <div className="min-h-dvh bg-canvas lg:flex" style={brandStyle}>
      <AppSidebar
        actor={actor}
        mobileOpen={mobileOpen}
        onMobileClose={closeMobile}
        collapsed={collapsed}
        onCollapsedChange={handleCollapsed}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileHeader onMenuOpen={() => setMobileOpen(true)} unreadCount={unreadCount} />
        <DesktopTopbar actor={actor} unreadCount={unreadCount} />
        <main className="min-w-0 flex-1 px-4 py-6 pb-24 sm:px-6 sm:py-8 lg:pb-8 xl:px-8">
          <div className="mx-auto w-full max-w-7xl">{children}</div>
        </main>
      </div>
      <MobileTabBar onMore={() => setMobileOpen(true)} />
    </div>
  );
}
