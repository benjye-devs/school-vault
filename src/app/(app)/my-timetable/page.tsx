import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarDays, Download, Eye } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { getPersonalTimetable } from '@/server/services/student-timetables';
import { listTimetables } from '@/server/services/timetables';
import { timetablePreviewKind } from '@/server/timetables/file-policy';
import { PersonalTimetableManager } from '@/components/personal-timetable-manager';
import { TimetablePreview } from '@/components/timetable-preview';
import { Badge, EmptyState, PageHeader } from '@/components/ui';
import { formatBytes, formatDate, semesterLabel, uploaderLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'My timetable' };

export default async function MyTimetablePage() {
  const actor = await requirePageActor();
  const [data, board] = await Promise.all([
    getPersonalTimetable(actor),
    // The official timetable is the same document for everyone; personal
    // uploads are optional personalisation on top of it.
    listTimetables(actor).catch(() => null),
  ]);
  const active = board?.active ?? null;
  const previewKind = active ? timetablePreviewKind(active.originalFilename) : null;

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        eyebrow="Academics"
        title="My timetable"
        description="The official class timetable is shown here for everyone, published by your class rep or administrator. Upload your own copy only if you want a personalised week view."
      />

      {active ? (
        <section className="cv-card overflow-clip" aria-label="Official class timetable">
          <header className="flex flex-col gap-2 border-b border-line px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">
                Official class timetable
              </p>
              <h2 className="mt-0.5 font-display text-xl font-semibold text-navy">{active.title}</h2>
              <p className="mt-0.5 text-sm text-muted">
                {active.academicYear} · {semesterLabel(active.semester)}
                {active.publishedAt ? ` · published ${formatDate(active.publishedAt)}` : ''}
              </p>
            </div>
            <Badge tone="ok">For everyone</Badge>
          </header>

          {active.description ? (
            <p className="border-b border-line px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap text-muted">
              {active.description}
            </p>
          ) : null}

          <TimetablePreview
            src={`/api/timetables/${active.id}/file?disposition=inline`}
            kind={previewKind}
            title={active.title}
          />

          {previewKind === null ? (
            <div className="px-4 py-6 text-sm text-muted">
              This timetable is a spreadsheet. Download it to open in Excel.
            </div>
          ) : null}

          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3">
            <p className="text-xs text-faint">
              {active.originalFilename} · {formatBytes(active.fileSize)} · uploaded by{' '}
              {uploaderLabel(active.uploaderName, active.uploaderRole)}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/timetable/${active.id}`} className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs">
                <Eye size={14} />
                Details
              </Link>
              <a
                href={`/api/timetables/${active.id}/file?disposition=attachment`}
                className="cv-btn cv-btn-primary px-2.5 py-1 text-xs"
              >
                <Download size={14} />
                Download
              </a>
            </div>
          </footer>
        </section>
      ) : (
        <EmptyState
          icon={<CalendarDays size={28} />}
          title="No official timetable has been published yet"
          description="When your class rep or administrator publishes the class timetable, it will appear here for everyone — no upload needed."
          action={
            actor.role === 'admin' || actor.role === 'course_rep' ? (
              <Link href="/timetable/upload" className="cv-btn cv-btn-primary">
                Upload timetable
              </Link>
            ) : null
          }
        />
      )}

      <section className="space-y-4" aria-label="Your personal timetable">
        <div>
          <h2 className="font-display text-xl font-semibold text-navy sm:text-2xl">Your personal timetable</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
            Optional. Upload a photo or PDF of your own timetable to extract your classes for the
            dashboard and week view, or add them manually. The official timetable above stays the
            same for everyone.
          </p>
        </div>
        <PersonalTimetableManager
          initialEntries={data.entries}
          initialUpload={data.latestUpload}
          lastUpdatedAt={data.lastUpdatedAt}
        />
      </section>
    </div>
  );
}
