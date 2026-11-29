import { getActor } from '@/server/auth/session';
import { countUnreadNotifications } from '@/server/services/notifications';
import { SiteHeader } from '@/components/site-header';
import { MobileBottomNav } from '@/components/primary-tabs';
import { InstallPrompt } from '@/components/install-prompt';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await getActor();
  const unreadCount = actor ? await countUnreadNotifications(actor) : 0;

  return (
    <div className="min-h-dvh bg-[#f4f6fa]">
      <SiteHeader actor={actor} unreadCount={unreadCount} />
      <div className="mx-auto w-full max-w-7xl px-4 pt-6 pb-28 sm:px-6 sm:pt-8 lg:pb-8">
        <main className="min-w-0">{children}</main>
      </div>
      {actor ? <MobileBottomNav /> : null}
      <InstallPrompt />
    </div>
  );
}
