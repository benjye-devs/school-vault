'use client';

import Link from 'next/link';
import { Plus, Users, CalendarCheck, CheckCircle2, Clock } from 'lucide-react';
import type { CourseRepAttendanceSummary } from '@/lib/types';
import { EmptyState, StatusBadge } from '@/components/ui';

interface CourseRepAttendanceViewProps {
  summary: CourseRepAttendanceSummary;
}

export function CourseRepAttendanceView({ summary }: CourseRepAttendanceViewProps) {
  return (
    <div className="space-y-8">
      {/* Overview Stat Tiles */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="cv-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Students in Class</p>
          <p className="mt-1 text-2xl font-bold text-navy">{summary.totalStudents}</p>
          <p className="mt-0.5 text-xs text-faint">Registered students</p>
        </div>

        <div className="cv-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Sessions Conducted</p>
          <p className="mt-1 text-2xl font-bold text-navy">{summary.totalSessions}</p>
          <p className="mt-0.5 text-xs text-faint">For your assigned courses</p>
        </div>

        <div className="cv-card p-4 sm:col-span-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Latest Session</p>
          {summary.latestSession ? (
            <div className="mt-1 flex items-baseline justify-between">
              <div>
                <p className="font-semibold text-navy text-sm">
                  {summary.latestSession.courseName}
                </p>
                <p className="text-xs text-muted">
                  {summary.latestSession.sessionDate} at {summary.latestSession.startTime}
                  {summary.latestSession.topic ? ` · ${summary.latestSession.topic}` : ''}
                </p>
              </div>
              <StatusBadge status={summary.latestSession.status} />
            </div>
          ) : (
            <p className="mt-1 text-sm text-faint">No sessions conducted yet.</p>
          )}
        </div>
      </section>

      {/* Sessions List */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-navy">Class Attendance Sessions</h2>
            <p className="text-xs text-muted">
              Select a session to mark or update student attendance.
            </p>
          </div>

          <Link href="/attendance/new" className="cv-btn cv-btn-primary">
            <Plus size={16} />
            New Attendance Session
          </Link>
        </div>

        {summary.recentSessions.length === 0 ? (
          <EmptyState
            title="No attendance sessions yet"
            description="Create your first session to start taking attendance for your assigned class."
            action={
              <Link href="/attendance/new" className="cv-btn cv-btn-primary mt-2">
                <Plus size={16} />
                Create Session
              </Link>
            }
          />
        ) : (
          <div className="cv-card overflow-x-auto">
            <table className="cv-table w-full">
              <thead>
                <tr>
                  <th>Date & Time</th>
                  <th>Course</th>
                  <th>Topic / Description</th>
                  <th className="text-center">Attendance Status</th>
                  <th className="text-center">Present / Total</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {summary.recentSessions.map((session) => (
                  <tr key={session.id} className="hover:bg-surface-2/40 transition-colors">
                    <td className="whitespace-nowrap font-medium text-navy text-xs">
                      {session.sessionDate}
                      <span className="ml-1 text-faint font-normal">{session.startTime}</span>
                    </td>
                    <td>
                      <span className="font-medium text-navy">{session.courseName}</span>
                      {session.courseCode ? (
                        <span className="ml-1.5 font-mono text-xs text-muted">({session.courseCode})</span>
                      ) : null}
                    </td>
                    <td className="text-xs text-muted">
                      {session.topic || <span className="text-faint italic">No topic specified</span>}
                    </td>
                    <td className="text-center">
                      <StatusBadge status={session.status} />
                    </td>
                    <td className="text-center text-xs">
                      <strong className="text-ok">{session.presentCount}</strong>
                      <span className="text-faint"> / {session.studentCount}</span>
                    </td>
                    <td className="text-right">
                      <Link
                        href={`/attendance/${session.id}`}
                        className="cv-btn cv-btn-secondary py-1 text-xs"
                      >
                        {session.status === 'finalized' ? 'View / Edit' : 'Mark Attendance'}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
