'use client';

import { useMemo, useState } from 'react';
import { CheckCircle2, Clock, XCircle, HelpCircle, Filter } from 'lucide-react';
import type { StudentAttendanceHistoryItem, StudentAttendanceStat } from '@/lib/types';
import { Card, EmptyState, StatTile, StatusBadge } from '@/components/ui';

interface StudentAttendanceViewProps {
  stats: StudentAttendanceStat;
  history: StudentAttendanceHistoryItem[];
}

export function StudentAttendanceView({ stats, history }: StudentAttendanceViewProps) {
  const [courseFilter, setCourseFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const uniqueCourses = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of history) {
      map.set(h.courseId, h.courseName);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [history]);

  const filteredHistory = useMemo(() => {
    return history.filter((h) => {
      if (courseFilter !== 'all' && h.courseId !== courseFilter) return false;
      if (statusFilter !== 'all' && h.status !== statusFilter) return false;
      return true;
    });
  }, [history, courseFilter, statusFilter]);

  const percentageColor =
    stats.attendancePercentage === null
      ? 'text-muted'
      : stats.attendancePercentage >= 75
        ? 'text-ok'
        : stats.attendancePercentage >= 50
          ? 'text-warn'
          : 'text-danger';

  return (
    <div className="space-y-6">
      {/* Attendance Statistics Cards */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="cv-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Classes Held</p>
          <p className="mt-1 text-2xl font-bold text-navy">{stats.totalFinalizedSessions}</p>
          <p className="mt-0.5 text-xs text-faint">Finalized sessions</p>
        </div>

        <div className="cv-card border-ok/30 bg-ok-soft/30 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-ok">Attended</p>
          <p className="mt-1 text-2xl font-bold text-ok">{stats.presentCount + stats.lateCount}</p>
          <p className="mt-0.5 text-xs text-faint">Present or late sessions</p>
        </div>

        <div className="cv-card border-danger/30 bg-danger-soft/30 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-danger">Missed</p>
          <p className="mt-1 text-2xl font-bold text-danger">{stats.absentCount}</p>
          <p className="mt-0.5 text-xs text-faint">Absent sessions</p>
        </div>

        <div className="cv-card border-warn/30 bg-warn-soft/30 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-warn">Late</p>
          <p className="mt-1 text-2xl font-bold text-warn">{stats.lateCount}</p>
          <p className="mt-0.5 text-xs text-faint">Late arrivals</p>
        </div>

        <div className="cv-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Attendance Rate</p>
          <p className={`mt-1 text-2xl font-bold ${percentageColor}`}>
            {stats.attendancePercentage === null ? 'N/A' : `${stats.attendancePercentage}%`}
          </p>
          <p className="mt-0.5 text-xs text-faint">
            {stats.attendancePercentage === null
              ? 'No marked sessions yet'
              : stats.attendancePercentage >= 75
                ? 'Good standing'
                : 'Below target'}
          </p>
        </div>
      </section>

      {/* History Section */}
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-navy">Personal Attendance History</h2>

          {/* Filter selectors */}
          <div className="flex flex-wrap items-center gap-2">
            {uniqueCourses.length > 1 ? (
              <select
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                className="cv-input py-1 text-xs"
              >
                <option value="all">All courses</option>
                {uniqueCourses.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            ) : null}

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="cv-input py-1 text-xs"
            >
              <option value="all">All statuses</option>
              <option value="present">Present</option>
              <option value="absent">Absent</option>
              <option value="late">Late</option>
              <option value="pending">Pending</option>
            </select>
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <EmptyState
            title="No attendance records"
            description="You don't have any attendance records matching your criteria."
          />
        ) : (
          <div className="cv-card overflow-x-auto">
            <table className="cv-table w-full">
              <thead>
                <tr>
                  <th>Date & Time</th>
                  <th>Course</th>
                  <th>Topic / Description</th>
                  <th className="text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredHistory.map((item) => (
                  <tr key={item.id} className="hover:bg-surface-2/40 transition-colors">
                    <td className="whitespace-nowrap font-medium text-navy text-xs">
                      {item.sessionDate}
                      <span className="ml-1 text-faint font-normal">{item.startTime}</span>
                    </td>
                    <td>
                      <span className="font-medium text-navy">{item.courseName}</span>
                      {item.courseCode ? (
                        <span className="ml-1.5 text-xs text-muted font-mono">({item.courseCode})</span>
                      ) : null}
                    </td>
                    <td className="text-muted text-xs">
                      {item.topic || <span className="text-faint italic">No topic specified</span>}
                    </td>
                    <td className="text-right">
                      <StatusBadge status={item.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
