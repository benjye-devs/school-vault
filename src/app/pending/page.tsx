import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Clock, Library, ShieldX } from 'lucide-react';
import { getActor } from '@/server/auth/session';
import { SignOutButton } from '@/components/sign-out-button';
import { Notice } from '@/components/ui';

export const metadata: Metadata = { title: 'Registration status' };

/**
 * Status page for accounts that cannot use the library yet.
 *
 * A pending or rejected account can sign in (so it can see where it stands and
 * sign out) but every protected page and API refuses it. This page is outside
 * the `(app)` group so it does not depend on the approval guard.
 */
export default async function PendingPage() {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (actor.registrationStatus === 'approved') redirect('/dashboard');

  const rejected = actor.registrationStatus === 'rejected';
  const Icon = rejected ? ShieldX : Clock;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-navy text-white">
              <Library size={17} />
            </span>
            <span className="text-[15px] font-semibold tracking-tight text-navy">ClassVault</span>
          </Link>
          <SignOutButton />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 items-center px-4 py-12 sm:px-6">
        <section className="cv-card w-full p-6">
          <span
            className={`flex h-11 w-11 items-center justify-center rounded-full ${
              rejected ? 'bg-danger-soft text-danger' : 'bg-warn-soft text-warn'
            }`}
          >
            <Icon size={22} />
          </span>

          <h1 className="mt-4 text-xl">
            {rejected ? 'Your registration was not approved' : 'Your registration is pending'}
          </h1>

          <p className="mt-1 text-sm text-muted">
            {rejected
              ? 'An administrator reviewed your application and did not approve it. You cannot use the library or see assignments with this account.'
              : 'Your account has been created and is waiting for an administrator to review it. You will be able to use the library and see assignments as soon as it is approved.'}
          </p>

          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted">Index number</dt>
              <dd className="font-mono text-xs">{actor.indexNumber}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted">Name</dt>
              <dd className="font-medium">{actor.displayName ?? '—'}</dd>
            </div>
          </dl>

          {rejected && actor.rejectionReason ? (
            <div className="mt-4">
              <Notice tone="danger" title="Reason given">
                {actor.rejectionReason}
              </Notice>
            </div>
          ) : null}

          <p className="mt-5 border-t border-line pt-4 text-xs text-faint">
            If you think this is a mistake, contact your class administrator or course
            representative.
          </p>
        </section>
      </main>

      <footer className="border-t border-line py-5 text-center text-xs text-faint">
        ClassVault — a virtual class library.
      </footer>
    </div>
  );
}
