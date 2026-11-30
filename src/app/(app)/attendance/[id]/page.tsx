import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Calendar, Clock, MapPin } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { getAttendanceSession } from '@/server/services/attendance';
import { PageHeader, StatusBadge } from '@/components/ui';
import { MarkingBoard } from '@/components/attendance/marking-board';
import { AttendanceCodeManager } from '@/components/attendance/attendance-code-manager';
import { getAttendanceCodeStatus } from '@/server/services/attendance-codes';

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
    <div className="space-y-6">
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
                {session.academicYear} · Semester {session.semester}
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
        <div className="rounded-lg border border-line bg-surface p-4 text-xs">
          <p className="font-semibold uppercase tracking-wider text-faint mb-1">Session Topic</p>
          <p className="text-navy text-sm">{session.topic}</p>
        </div>
      ) : null}

      <div className="rounded-lg border border-line bg-surface p-4 text-xs">
        <p className="flex items-center gap-2 font-semibold uppercase tracking-wider text-faint">
          <MapPin size={13} />
          Attendance verification
        </p>
        <p className="mt-1 text-navy">
          {session.locationEnabled && session.permittedRadiusMeters
            ? `GPS verified attendance · ${session.permittedRadiusMeters} metre radius from the registered classroom.`
            : 'Legacy code-only session · no GPS geofence configured.'}
        </p>
        {canEdit && codeStatus && codeStatus.flaggedCount > 0 ? (
          <p className="mt-1 text-warn">
            {codeStatus.flaggedCount} check-in(s) flagged for review due to near-boundary or weaker GPS fixes.
          </p>
        ) : null}
      </div>

      {canEdit && codeStatus ? (
        <AttendanceCodeManager
          sessionId={session.id}
          sessionStatus={session.status}
          initialStatus={codeStatus}
          initialRecords={session.records}
        />
      ) : null}

      {/* Marking Board */}
      <MarkingBoard session={session} canEdit={canEdit} isAdmin={isAdmin} />
    </div>
  );
}
