import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageActor } from '@/server/auth/guards';
import { Card, Notice, PageHeader } from '@/components/ui';

export const metadata: Metadata = { title: 'Privacy and security' };

export default async function PrivacyPage() {
  await requirePageActor();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Privacy and security"
        description="How ClassVault protects your academic account and data."
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-sm font-semibold">Your session</h2>
          <p className="mt-1 text-sm text-muted">
            ClassVault uses an HTTP-only session cookie. The server stores a one-way hash of the
            session token, not the token itself.
          </p>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold">Your saved materials</h2>
          <p className="mt-1 text-sm text-muted">
            The Saved tab contains materials you bookmarked for later. Saved items are attached to
            your account and are not shared with other students.
          </p>
          <Link href="/bookmarks" className="mt-3 inline-block text-sm font-medium text-accent hover:underline">
            View saved materials →
          </Link>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold">Role-based access</h2>
          <p className="mt-1 text-sm text-muted">
            Students view their own attendance. Course representatives are limited to courses they
            are assigned to, and administrators use university-wide controls. These checks are
            enforced on the server.
          </p>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold">Security controls</h2>
          <p className="mt-1 text-sm text-muted">
            You can update your profile details and change your password at any time. Changing your
            password signs out your other devices.
          </p>
          <Link href="/account#settings" className="mt-3 inline-block text-sm font-medium text-accent hover:underline">
            Open security settings →
          </Link>
        </Card>
      </div>

      <Notice tone="info" title="Questions about your data?">
        Contact your administrator for help with account details, access, or institutional data
        handling.
      </Notice>
    </div>
  );
}
