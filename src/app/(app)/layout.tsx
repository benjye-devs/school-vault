import { getActor } from '@/server/auth/session';
import { countUnreadNotifications } from '@/server/services/notifications';
import { SiteHeader } from '@/components/site-header';
import { AppSidebar } from '@/components/app-sidebar';
import { InstallPrompt } from '@/components/install-prompt';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await getActor();
  const unreadCount = actor ? await countUnreadNotifications(actor) : 0;

  return (
    <div className="min-h-dvh bg-[#f4f6fa]">
      <SiteHeader actor={actor} unreadCount={unreadCount} />
      <div className="mx-auto flex w-full max-w-7xl gap-8 px-4 py-6 sm:px-6 sm:py-8">
        {actor ? <AppSidebar role={actor.role} /> : null}
        <main className="min-w-0 flex-1">{children}</main>
      </div>
      <InstallPrompt />
    </div>
  );
}
