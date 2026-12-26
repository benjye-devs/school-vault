import { getActor } from '@/server/auth/session';
import { withActor, withActorSession } from '@/server/db/client';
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

  // Per-school accent colour (Admin → Settings). Best-effort: any failure
  // (including the 0033 migration not yet applied) falls back to the
  // ClassVault forest-green default.
  let brandColor: string | null = null;
  try {
    brandColor = await withActorSession(actor.id, () =>
      withActor(actor.id, async (tx) => {
        const r = await tx.query<{ brand_color: string | null }>(
          'SELECT brand_color FROM public.schools WHERE id = $1',
          [actor.schoolId],
        );
        return r.rows[0]?.brand_color ?? null;
      }),
    );
    if (brandColor && !/^#[0-9a-fA-F]{6}$/.test(brandColor)) brandColor = null;
  } catch {
    brandColor = null;
  }

  return (
    <AppShell actor={actor} unreadCount={unreadCount} brandColor={brandColor}>
      {children}
      <InstallPrompt />
    </AppShell>
  );
}
