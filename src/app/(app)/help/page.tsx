import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageActor } from '@/server/auth/guards';
import { Card, Notice, PageHeader } from '@/components/ui';
import { roleLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Help and support' };

export default async function HelpPage() {
  const actor = await requirePageActor();

  const roleLink =
    actor.role === 'student' ? (
      {
        href: '/requests',
        title: 'Request missing material',
        body: 'Ask your course representatives for slides or notes that are not in the library yet.',
      }
    ) : actor.role === 'course_rep' ? (
      {
        href: '/requests',
        title: 'Review material requests',
        body: 'Handle student requests and upload approved material to the relevant course.',
      }
    ) : (
      {
        href: '/admin/settings',
        title: 'Administration settings',
        body: 'Review platform settings and moderation controls available to administrators.',
      }
    );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Help and support"
        description={`Quick guidance for your ${roleLabel(actor.role).toLowerCase()} account.`}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-sm font-semibold">Find learning material</h2>
          <p className="mt-1 text-sm text-muted">
            Search across courses, materials, assignments, and your saved items from one place.
          </p>
          <Link href="/search" className="mt-3 inline-block text-sm font-medium text-accent hover:underline">
            Open search →
          </Link>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold">{roleLink.title}</h2>
          <p className="mt-1 text-sm text-muted">{roleLink.body}</p>
          <Link href={roleLink.href} className="mt-3 inline-block text-sm font-medium text-accent hover:underline">
            Go to {roleLink.title.toLowerCase()} →
          </Link>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold">Check attendance</h2>
          <p className="mt-1 text-sm text-muted">
            Students see their own records. Representatives and administrators only manage sessions
            allowed by their role and course assignments.
          </p>
          <Link href="/attendance" className="mt-3 inline-block text-sm font-medium text-accent hover:underline">
            Open attendance →
          </Link>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold">Account and security</h2>
          <p className="mt-1 text-sm text-muted">
            Update your name or email, change your password, and review how ClassVault protects your
            account.
          </p>
          <Link href="/account#settings" className="mt-3 inline-block text-sm font-medium text-accent hover:underline">
            Open account settings →
          </Link>
        </Card>
      </div>

      <Notice tone="info" title="Need a person?">
        For account access or course-specific issues, contact your administrator or course
        representative. They can verify your identity and guide you through the next step.
      </Notice>
    </div>
  );
}
