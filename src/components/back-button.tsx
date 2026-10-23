'use client';

import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';

/**
 * Go back to the previous page.
 *
 * Sites used as an installed app have no browser chrome, so every page needs a
 * way back. When there is no history to return to (a bookmark opened directly),
 * the button falls back to the dashboard rather than doing nothing.
 */
export function BackButton() {
  const router = useRouter();
  const pathname = usePathname();

  // The dashboard is home: there is nothing above it.
  if (pathname === '/dashboard') return null;

  function goBack() {
    if (window.history.length > 1) {
      router.back();
      return;
    }
    router.push('/dashboard');
  }

  return (
    <button
      type="button"
      onClick={goBack}
      aria-label="Go back"
      title="Go back"
      className="cv-btn cv-btn-ghost -ml-1 gap-1 px-2 py-1 text-muted hover:text-navy"
    >
      <ArrowLeft size={18} />
      <span className="hidden text-sm sm:inline">Back</span>
    </button>
  );
}
