'use client';

import { useRouter } from 'next/navigation';
import { LogOut } from 'lucide-react';

export function SignOutButton() {
  const router = useRouter();

  async function signOut() {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.push('/login');
      router.refresh();
    }
  }

  return (
    <button type="button" onClick={signOut} className="cv-btn cv-btn-ghost px-2" title="Sign out">
      <LogOut size={17} />
      <span className="sr-only sm:not-sr-only sm:ml-1">Sign out</span>
    </button>
  );
}
