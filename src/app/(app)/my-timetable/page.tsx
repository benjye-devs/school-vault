import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarDays, Download, Eye } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { getPersonalTimetable } from '@/server/services/student-timetables';
import { getActivePublishedTimetableEntries, listTimetables } from '@/server/services/timetables';
import { WEEKDAY_NAMES } from '@/lib/timetable-next';
import type { PublishedTimetableEntry } from '@/lib/types';
import { timetablePreviewKind } from '@/server/timetables/file-policy';
import { PersonalTimetableManager } from '@/components/personal-timetable-manager';
import { TimetablePreview } from '@/components/timetable-preview';
import { Badge, EmptyState, PageHeader } from '@/components/ui';
import { formatBytes, formatDate, semesterLabel, uploaderLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'My timetable' };

export default async function MyTimetablePage() {
  const actor = await requirePageActor();
  const [data, board, publishedEntries] = await Promise.all([
    getPersonalTimetable(actor),
    // The official timetable is the same document for everyone; personal
    // uploads are optional personalisation on top of it.
    listTimetables(actor).catch(() => null),
    // Extract structured classes from the published document once (cached
    // afterwards for every member). Never blocks the document preview.
    getActivePublishedTimetableEntries(actor, { extractIfMissing: true }).catch(
      () => [] as PublishedTimetableEntry[],
    ),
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

      {publishedEntries.length > 0 ? (
        <section className="space-y-3" aria-label="Official timetable week view">
          <div>
            <h2 className="font-display text-xl font-semibold text-navy sm:text-2xl">Week view</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
              Classes read from the official timetable — the same for everyone in the class.
            </p>
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {WEEKDAY_NAMES.map((day, dayIdx) => {
              const dayEntries = publishedEntries.filter((e) => e.dayOfWeek === dayIdx);
              if (dayEntries.length === 0) return null;
              return (
                <div key={day} className="cv-card p-4">
                  <h3 className="text-sm font-semibold text-navy">{day}</h3>
                  <ul className="mt-2 space-y-2.5">
                    {dayEntries.map((entry) => (
                      <li key={entry.id} className="text-sm">
                        <span className="font-medium tabular-nums text-accent-hover">
                          {entry.startTime}–{entry.endTime}
                        </span>{' '}
                        <span className="font-medium text-navy">{entry.courseTitle}</span>
                        {entry.courseCode ? (
                          <span className="text-muted"> ({entry.courseCode})</span>
                        ) : null}
                        {entry.venue || entry.lecturer ? (
                          <span className="block text-xs text-muted">
                            {[entry.venue, entry.lecturer].filter(Boolean).join(' · ')}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      ) : active ? (
        <p className="text-sm text-muted">
          We couldn&apos;t read structured classes from the official document yet — the preview
          above is the source of truth.
        </p>
      ) : null}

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
