import { getActor } from '@/server/auth/session';
import { countUnreadNotifications } from '@/server/services/notifications';
import { AppShell } from '@/components/app-shell';
import { InstallPrompt } from '@/components/install-prompt';
import { SiteHeader } from '@/components/site-header';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await getActor();
  // Don't block shell rendering on the unread count; the bell fetches the real value client-side.
  const unreadCount = 0;

  // Fallback for unauthenticated edge cases; guarded pages redirect before here.
  if (!actor) {
    return (
      <div className="min-h-dvh bg-canvas">
        <SiteHeader actor={null} unreadCount={0} />
        <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
          <main className="min-w-0">{children}</main>
        </div>
      </div>
    );
  }

  return (
    <AppShell actor={actor} unreadCount={unreadCount}>
      {children}
      <InstallPrompt />
    </AppShell>
  );
}
