import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Calendar, Clock, MapPin } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { getAttendanceSession } from '@/server/services/attendance';
import { Notice, PageHeader, StatusBadge } from '@/components/ui';
import { MarkingBoard } from '@/components/attendance/marking-board';
import { AttendanceCodeManager } from '@/components/attendance/attendance-code-manager';
import { QRCodeDisplay } from '@/components/attendance/QRCodeDisplay';
import { getAttendanceCodeStatus } from '@/server/services/attendance-codes';
import { semesterLabel } from '@/lib/format';

interface PageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  return {
    title: `Attendance Session ${id.slice(0, 8)}`,
  };
}

export default async function AttendanceSessionPage({ params }: PageProps) {
  const actor = await requirePageActor();
  const { id } = await params;

  let session;
  try {
    session = await getAttendanceSession(actor, id);
  } catch (error) {
    notFound();
  }

  const canEdit = actor.role === 'admin' || actor.role === 'course_rep';
  const isAdmin = actor.role === 'admin';
  const codeStatus = canEdit ? await getAttendanceCodeStatus(actor, id) : null;

  return (
    <div className="space-y-8">
      <div>
        <Link
          href="/attendance"
          className="inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-navy transition-colors mb-3"
        >
          <ChevronLeft size={14} />
          Back to Attendance
        </Link>
        <PageHeader
          title={session.courseName}
          description={
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted mt-1">
              {session.courseCode ? (
                <span className="font-mono font-medium text-navy">{session.courseCode}</span>
              ) : null}
              <span className="flex items-center gap-1">
                <Calendar size={13} className="text-faint" />
                {session.sessionDate}
              </span>
              <span className="flex items-center gap-1">
                <Clock size={13} className="text-faint" />
                {session.startTime}
              </span>
              <span>
                {session.academicYear} · {semesterLabel(session.semester)}
              </span>
            </div>
          }
          actions={
            <div className="flex items-center gap-2">
              <StatusBadge status={session.status} />
            </div>
          }
        />
      </div>

      {session.topic ? (
        <section className="cv-card p-5" aria-labelledby="session-topic-heading">
          <h2
            id="session-topic-heading"
            className="text-xs font-semibold uppercase tracking-wide text-muted"
          >
            Session topic
          </h2>
          <p className="mt-1 text-sm leading-6 break-words text-navy">{session.topic}</p>
        </section>
      ) : null}

      <Notice
        tone={
          canEdit && codeStatus && codeStatus.flaggedCount > 0 ? 'warning' : 'info'
        }
        title="Attendance verification"
      >
        <span className="flex flex-wrap items-center gap-1.5">
          <MapPin size={14} aria-hidden />
          {session.locationEnabled && session.permittedRadiusMeters
            ? `GPS verified attendance · ${session.permittedRadiusMeters} metre radius from the registered classroom.`
            : 'This session has no classroom location configured, so student check-in is unavailable.'}
        </span>
        {canEdit && codeStatus && codeStatus.flaggedCount > 0 ? (
          <span className="mt-1 block">
            {codeStatus.flaggedCount} check-in
            {codeStatus.flaggedCount === 1 ? '' : 's'} flagged for review due to near-boundary or
            weaker GPS fixes.
          </span>
        ) : null}
      </Notice>

      {canEdit && codeStatus ? (
        <>
          <AttendanceCodeManager
            sessionId={session.id}
            sessionStatus={session.status}
            initialStatus={codeStatus}
            initialRecords={session.records}
          />
          <QRCodeDisplay
            sessionId={session.id}
            sessionStatus={session.status}
            initialToken={null}
            initialExpiresAt={null}
            canEdit={canEdit}
          />
        </>
      ) : null}

      {/* Marking Board */}
      <MarkingBoard session={session} canEdit={canEdit} isAdmin={isAdmin} />
    </div>
  );
}
