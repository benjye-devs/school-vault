import type { Metadata } from 'next';
import { requirePageActor } from '@/server/auth/guards';
import { getPersonalTimetable } from '@/server/services/student-timetables';
import { PersonalTimetableManager } from '@/components/personal-timetable-manager';
import { PageHeader } from '@/components/ui';

export const metadata: Metadata = { title: 'My timetable' };

export default async function MyTimetablePage() {
  const actor = await requirePageActor();
  const data = await getPersonalTimetable(actor);
  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        eyebrow="Academics"
        title="My timetable"
        description="Upload a photo or PDF of your timetable. ClassVault extracts your classes for review, then organises your week."
      />
      <PersonalTimetableManager
        initialEntries={data.entries}
        initialUpload={data.latestUpload}
        lastUpdatedAt={data.lastUpdatedAt}
      />
    </div>
  );
}