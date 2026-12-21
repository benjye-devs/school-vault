import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageActor } from '@/server/auth/guards';
import { getOwnContact } from '@/server/services/auth';
import { DetailRow, PageHeader } from '@/components/ui';
import { ChangePasswordForm } from '@/components/change-password-form';
import { EditProfileForm } from '@/components/edit-profile-form';
import { TelegramLinkPanel } from '@/components/telegram-link-panel';
import { formatDate, roleLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Profile' };

export default async function AccountPage() {
  const actor = await requirePageActor();
  const contact = await getOwnContact(actor);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Personal"
        title="My Profile"
        description="Manage your profile details, account information, and password in one place."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-8">
          <section className="cv-card p-5">
            <h2 className="text-sm font-semibold">Profile</h2>
            <dl className="mt-2">
              <DetailRow label="Index number">
                <span className="font-mono">{actor.indexNumber}</span>
              </DetailRow>
              <DetailRow label="Name">{actor.displayName ?? '—'}</DetailRow>
              <DetailRow label="Email">{contact.email ?? 'Not set'}</DetailRow>
              <DetailRow label="Phone">{contact.phone ?? 'Not set'}</DetailRow>
              <DetailRow label="Role">{roleLabel(actor.role)}</DetailRow>
              <DetailRow label="Status">
                {actor.accountStatus === 'active' ? 'Active' : actor.accountStatus}
              </DetailRow>
              <DetailRow label="Signed in">{formatDate(new Date().toISOString())}</DetailRow>
            </dl>

            <p className="mt-4 border-t border-line pt-4 text-xs text-faint">
              Your index number is your identity in ClassVault and cannot be changed here. If it is
              wrong, contact your administrator.
            </p>
          </section>

          <EditProfileForm initialName={actor.displayName ?? ''} initialEmail={contact.email ?? ''} initialPhone={contact.phone ?? ''} />
          {actor.role === 'course_rep' ? <TelegramLinkPanel /> : null}
        </div>

        <div id="settings" className="scroll-mt-32">
          <ChangePasswordForm />
        </div>
      </div>

      {actor.role === 'student' ? (
        <p className="text-sm text-muted">
          Need slides that are missing?{' '}
          <Link href="/requests" className="text-accent hover:underline">
            Ask a course representative
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}
