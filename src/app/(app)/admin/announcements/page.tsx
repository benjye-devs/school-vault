import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { EmptyState, PageHeader } from '@/components/ui';

export const metadata: Metadata = { title: 'Announcements' };

export default async function AdminAnnouncementsPage() {
  await requirePageAdmin();
  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Administration" title="Announcements" description="Platform announcements require a real persistence model and delivery/audience rules before exposing controls." />
      <EmptyState
        title="Announcements are not enabled in this deployment"
        description="No announcements table or admin announcement workflow exists in the current schema. To avoid fake controls, this section is intentionally read-only until a real announcements model (create/edit/archive, targeting, publish/schedule/expiry, audit trail) is added with a reversible migration."
      />
      <section className="cv-card p-5 sm:p-6">
        <h2 className="text-base font-semibold text-navy">What would be required for a real implementation</h2>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Supabase migration for announcements, targets (all/students/reps/course), status, schedule/expiry, and audit references.</li>
          <li>Server-side admin APIs with validation, RLS/policies, and audit logging.</li>
          <li>Visible student/rep delivery surface (dashboard/notifications) backed by real records.</li>
        </ul>
      </section>
    </div>
  );
}
