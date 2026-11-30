'use client';

import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/components/modal';
import { EmptyState, Notice } from '@/components/ui';
import type {
  AttendanceAnalytics,
  StudentAttendanceHistoryEntry,
} from '@/server/services/attendance-analytics';

type ExportFormat = 'pdf-summary' | 'pdf-register' | 'excel';
type CourseSort = 'course' | 'students' | 'sessions' | 'average' | 'low';

function queryString(filters: AttendanceAnalytics['filters']): string {
  const query = new URLSearchParams();
  if (filters.courseId) query.set('courseId', filters.courseId);
  if (filters.academicYear) query.set('academicYear', filters.academicYear);
  if (filters.semester !== undefined) query.set('semester', String(filters.semester));
  if (filters.startDate) query.set('startDate', filters.startDate);
  if (filters.endDate) query.set('endDate', filters.endDate);
  query.set('threshold', String(filters.threshold));
  return query.toString();
}

function attendanceLabel(value: number | null): string {
  return value === null ? 'N/A' : `${value}%`;
}

function attendanceTone(value: number | null): string {
  if (value === null) return 'text-muted';
  if (value < 75) return 'text-danger';
  if (value < 85) return 'text-warn';
  return 'text-ok';
}

function MonthlyLineChart({ analytics }: { analytics: AttendanceAnalytics }) {
  const points = analytics.monthlyTrends
    .map((trend, index) => {
      if (trend.averageAttendancePercentage === null) return null;
      const x = analytics.monthlyTrends.length < 2
        ? 360
        : 24 + index * (672 / (analytics.monthlyTrends.length - 1));
      const y = 142 - trend.averageAttendancePercentage * 1.2;
      return `${x},${y}`;
    })
    .filter((point): point is string => point !== null);

  if (analytics.monthlyTrends.length === 0) {
    return <p className="text-sm text-muted">No finalized sessions in this date range.</p>;
  }

  return (
    <figure>
      <svg viewBox="0 0 720 170" role="img" aria-label="Average attendance percentage by month" className="h-44 w-full">
        <line x1="24" y1="142" x2="696" y2="142" stroke="currentColor" className="text-line" />
        <line x1="24" y1="22" x2="696" y2="22" stroke="currentColor" className="text-line" strokeDasharray="4 5" />
        <text x="0" y="26" className="fill-current text-[10px] text-muted">100%</text>
        <text x="4" y="146" className="fill-current text-[10px] text-muted">0%</text>
        {points.length > 1 ? (
          <polyline points={points.join(' ')} fill="none" stroke="#168568" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        ) : null}
        {analytics.monthlyTrends.map((trend, index) => {
          if (trend.averageAttendancePercentage === null) return null;
          const x = analytics.monthlyTrends.length < 2
            ? 360
            : 24 + index * (672 / (analytics.monthlyTrends.length - 1));
          const y = 142 - trend.averageAttendancePercentage * 1.2;
          return <circle key={trend.month} cx={x} cy={y} r="4" fill="#168568" />;
        })}
      </svg>
      <figcaption className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        {analytics.monthlyTrends.map((trend) => (
          <span key={trend.month}>{trend.month}: {attendanceLabel(trend.averageAttendancePercentage)}</span>
        ))}
      </figcaption>
    </figure>
  );
}

function MonthlyBars({ analytics }: { analytics: AttendanceAnalytics }) {
  const maxRecords = Math.max(
    1,
    ...analytics.monthlyTrends.flatMap((trend) => [
      trend.presentRecords,
      trend.absentRecords,
      trend.lateRecords,
    ]),
  );
  const groupWidth = analytics.monthlyTrends.length > 0
    ? 672 / analytics.monthlyTrends.length
    : 672;

  if (analytics.monthlyTrends.length === 0) {
    return <p className="text-sm text-muted">No finalized sessions in this date range.</p>;
  }

  return (
    <figure>
      <div className="mb-2 flex flex-wrap gap-4 text-xs text-muted">
        <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-ok" />Present</span>
        <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-danger" />Absent</span>
        <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-warn" />Late</span>
      </div>
      <svg viewBox="0 0 720 190" role="img" aria-label="Monthly present, absent and late attendance records" className="h-48 w-full">
        <line x1="24" y1="156" x2="696" y2="156" stroke="currentColor" className="text-line" />
        {analytics.monthlyTrends.map((trend, index) => {
          const x = 24 + index * groupWidth + groupWidth / 2;
          const barWidth = Math.min(12, Math.max(4, groupWidth / 5));
          const values = [
            { value: trend.presentRecords, color: '#168568' },
            { value: trend.absentRecords, color: '#c2413b' },
            { value: trend.lateRecords, color: '#b7791f' },
          ];
          return (
            <g key={trend.month}>
              {values.map((entry, barIndex) => {
                const height = entry.value / maxRecords * 126;
                return (
                  <rect
                    key={barIndex}
                    x={x - barWidth * 1.5 + barIndex * barWidth}
                    y={156 - height}
                    width={barWidth - 2}
                    height={height}
                    rx="2"
                    fill={entry.color}
                  />
                );
              })}
              <text x={x} y="176" textAnchor="middle" className="fill-current text-[9px] text-muted">
                {trend.month.slice(2)}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

export function AttendanceAnalyticsDashboard({
  initialAnalytics,
}: {
  initialAnalytics: AttendanceAnalytics;
}) {
  const [analytics, setAnalytics] = useState(initialAnalytics);
  const [filters, setFilters] = useState(initialAnalytics.filters);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [courseSort, setCourseSort] = useState<CourseSort>('average');
  const [sortAscending, setSortAscending] = useState(false);
  const [lowAttendanceAscending, setLowAttendanceAscending] = useState(true);
  const [historyTarget, setHistoryTarget] = useState<{
    studentId: string;
    studentName: string;
    courseId: string;
    courseName: string;
  } | null>(null);
  const [history, setHistory] = useState<StudentAttendanceHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const filterQuery = queryString(filters);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/attendance/analytics?${filterQuery}`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json() as { ok?: boolean; error?: string; analytics?: AttendanceAnalytics };
        if (!response.ok || !data.ok || !data.analytics) {
          throw new Error(data.error ?? 'Could not load attendance analytics.');
        }
        setAnalytics(data.analytics);
      })
      .catch((caught: unknown) => {
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setError(caught instanceof Error ? caught.message : 'Could not load attendance analytics.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filterQuery]);

  useEffect(() => {
    if (!historyTarget) return;
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError(null);
    const query = new URLSearchParams({
      studentId: historyTarget.studentId,
      courseId: historyTarget.courseId,
      ...Object.fromEntries(new URLSearchParams(filterQuery)),
    });
    fetch(`/api/attendance/analytics/history?${query}`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json() as {
          ok?: boolean;
          error?: string;
          history?: StudentAttendanceHistoryEntry[];
        };
        if (!response.ok || !data.ok || !data.history) {
          throw new Error(data.error ?? 'Could not load this student’s attendance history.');
        }
        setHistory(data.history);
      })
      .catch((caught: unknown) => {
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setHistoryError(caught instanceof Error ? caught.message : 'Could not load attendance history.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [historyTarget, filterQuery]);

  const sortedCourses = useMemo(() => {
    const courses = [...analytics.courses];
    courses.sort((a, b) => {
      let result = 0;
      if (courseSort === 'course') result = a.courseName.localeCompare(b.courseName);
      else if (courseSort === 'students') result = a.enrolledStudents - b.enrolledStudents;
      else if (courseSort === 'sessions') result = a.finalizedSessions - b.finalizedSessions;
      else if (courseSort === 'low') result = a.lowAttendanceStudents - b.lowAttendanceStudents;
      else result = (a.averageAttendancePercentage ?? -1) - (b.averageAttendancePercentage ?? -1);
      return sortAscending ? result : -result;
    });
    return courses;
  }, [analytics.courses, courseSort, sortAscending]);

  const lowStudents = useMemo(
    () => analytics.students
      .filter(
        (student) =>
          student.attendancePercentage !== null
          && student.attendancePercentage < filters.threshold,
      )
      .sort((a, b) => lowAttendanceAscending
        ? (a.attendancePercentage ?? 0) - (b.attendancePercentage ?? 0)
        : (b.attendancePercentage ?? 0) - (a.attendancePercentage ?? 0)),
    [analytics.students, filters.threshold, lowAttendanceAscending],
  );

  function updateFilter<K extends keyof typeof filters>(
    key: K,
    value: (typeof filters)[K] | undefined,
  ) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  async function download(format: ExportFormat) {
    setExporting(format);
    setError(null);
    try {
      const endpoint = format === 'excel' ? 'excel' : 'pdf';
      const reportQuery = new URLSearchParams(filterQuery);
      if (format !== 'excel') {
        reportQuery.set('reportType', format === 'pdf-register' ? 'register' : 'summary');
      }
      const response = await fetch(
        `/api/attendance/analytics/export/${endpoint}?${reportQuery}`,
      );
      if (!response.ok) {
        const data = await response.json() as { error?: string };
        throw new Error(data.error ?? `Could not generate the ${format.replace('-', ' ').toUpperCase()} report.`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `classvault-attendance-${format === 'excel' ? 'report.xlsx' : `${format.slice(4)}.pdf`}`;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not download the report.');
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="space-y-6">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <section className="cv-card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6" aria-label="Analytics filters">
        <label>
          <span className="cv-label text-xs">Course</span>
          <select
            className="cv-input"
            value={filters.courseId ?? 'all'}
            onChange={(event) => updateFilter('courseId', event.target.value === 'all' ? undefined : event.target.value)}
          >
            <option value="all">All assigned courses</option>
            {analytics.availableCourses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.courseCode ? `${course.courseCode} — ` : ''}{course.courseName}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="cv-label text-xs">Academic year</span>
          <select
            className="cv-input"
            value={filters.academicYear ?? 'all'}
            onChange={(event) => updateFilter('academicYear', event.target.value === 'all' ? undefined : event.target.value)}
          >
            <option value="all">All years</option>
            {analytics.academicYears.map((year) => <option key={year} value={year}>{year}</option>)}
          </select>
        </label>
        <label>
          <span className="cv-label text-xs">Semester</span>
          <select
            className="cv-input"
            value={filters.semester ?? 'all'}
            onChange={(event) => updateFilter('semester', event.target.value === 'all' ? undefined : Number(event.target.value))}
          >
            <option value="all">All semesters</option>
            {analytics.semesters.map((semester) => <option key={semester} value={semester}>Semester {semester}</option>)}
          </select>
        </label>
        <label>
          <span className="cv-label text-xs">Start date</span>
          <input
            type="date"
            className="cv-input"
            value={filters.startDate ?? ''}
            onChange={(event) => updateFilter('startDate', event.target.value || undefined)}
          />
        </label>
        <label>
          <span className="cv-label text-xs">End date</span>
          <input
            type="date"
            className="cv-input"
            value={filters.endDate ?? ''}
            onChange={(event) => updateFilter('endDate', event.target.value || undefined)}
          />
        </label>
        <label>
          <span className="cv-label text-xs">Low attendance threshold</span>
          <select
            className="cv-input"
            value={filters.threshold}
            onChange={(event) => updateFilter('threshold', Number(event.target.value))}
          >
            {[50, 60, 65, 70, 75, 80, 85, 90].map((threshold) => (
              <option key={threshold} value={threshold}>{threshold}%</option>
            ))}
          </select>
        </label>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted" aria-live="polite">
          {loading ? 'Updating analytics…' : `Updated ${new Date(analytics.generatedAt).toLocaleString()}`}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="cv-btn cv-btn-secondary" onClick={() => void download('pdf-summary')} disabled={exporting !== null}>
            {exporting === 'pdf-summary' ? 'Preparing summary…' : 'Summary PDF'}
          </button>
          <button type="button" className="cv-btn cv-btn-secondary" onClick={() => void download('pdf-register')} disabled={exporting !== null}>
            {exporting === 'pdf-register' ? 'Preparing register…' : 'Detailed register PDF'}
          </button>
          <button type="button" className="cv-btn cv-btn-primary" onClick={() => void download('excel')} disabled={exporting !== null}>
            {exporting === 'excel' ? 'Preparing Excel…' : 'Download Excel'}
          </button>
        </div>
      </div>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Attendance summary">
        <div className="cv-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Enrolled students</p>
          <p className="mt-1 text-2xl font-bold text-navy">{analytics.summary.totalStudents}</p>
          <p className="mt-0.5 text-xs text-faint">Unique students in selected courses</p>
        </div>
        <div className="cv-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Average attendance</p>
          <p className="mt-1 text-2xl font-bold text-navy">{attendanceLabel(analytics.summary.averageAttendancePercentage)}</p>
          <p className="mt-0.5 text-xs text-faint">Present and late marks count as attended</p>
        </div>
        <div className="cv-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Finalized sessions</p>
          <p className="mt-1 text-2xl font-bold text-navy">{analytics.summary.totalFinalizedSessions}</p>
          <p className="mt-0.5 text-xs text-faint">Draft sessions are excluded</p>
        </div>
        <div className="cv-card border-danger/30 bg-danger-soft/30 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-danger">Students requiring attention</p>
          <p className="mt-1 text-2xl font-bold text-danger">{analytics.summary.lowAttendanceStudents}</p>
          <p className="mt-0.5 text-xs text-faint">Below {filters.threshold}% attendance</p>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-navy">Course-by-course performance</h2>
        {analytics.courses.length === 0 ? (
          <EmptyState title="No courses found" description="No courses match the selected analytics filters." />
        ) : (
          <div className="cv-card overflow-x-auto">
            <table className="cv-table w-full">
              <thead>
                <tr>
                  {([
                    ['course', 'Course'],
                    ['students', 'Enrolled'],
                    ['sessions', 'Finalized sessions'],
                    ['average', 'Average attendance'],
                    ['low', 'Below threshold'],
                  ] as const).map(([key, label]) => (
                    <th key={key} className={key === 'course' ? '' : 'text-right'}>
                      <button
                        type="button"
                        className="font-semibold hover:text-accent"
                        onClick={() => {
                          setSortAscending(courseSort === key ? !sortAscending : key === 'course');
                          setCourseSort(key);
                        }}
                      >
                        {label}{courseSort === key ? (sortAscending ? ' ↑' : ' ↓') : ''}
                      </button>
                    </th>
                  ))}
                  <th className="text-right">Above 75%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {sortedCourses.map((course) => (
                  <tr key={course.courseId}>
                    <td>
                      <button
                        type="button"
                        className="text-left font-medium text-navy hover:text-accent hover:underline"
                        onClick={() => updateFilter('courseId', course.courseId)}
                      >
                        {course.courseName}
                        {course.courseCode ? <span className="ml-1.5 font-mono text-xs text-muted">({course.courseCode})</span> : null}
                      </button>
                      <span className="block text-xs text-faint">{course.academicYear} · Semester {course.semester}</span>
                    </td>
                    <td className="text-right tabular-nums">{course.enrolledStudents}</td>
                    <td className="text-right tabular-nums">{course.finalizedSessions}</td>
                    <td className={`text-right font-medium ${attendanceTone(course.averageAttendancePercentage)}`}>
                      {attendanceLabel(course.averageAttendancePercentage)}
                    </td>
                    <td className="text-right tabular-nums">{course.lowAttendanceStudents}</td>
                    <td className="text-right tabular-nums">{course.above75Students}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <article className="cv-card p-4">
          <h2 className="mb-3 text-sm font-semibold text-navy">Monthly average attendance</h2>
          <MonthlyLineChart analytics={analytics} />
        </article>
        <article className="cv-card p-4">
          <h2 className="mb-3 text-sm font-semibold text-navy">Monthly attendance records</h2>
          <MonthlyBars analytics={analytics} />
        </article>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-navy">Students requiring attention</h2>
          <p className="mt-0.5 text-xs text-muted">
            Only finalized, marked attendance is included. Pending marks are excluded.
          </p>
        </div>
        {lowStudents.length === 0 ? (
          <EmptyState
            title="No students below the selected threshold"
            description="Students with no marked finalized sessions are shown as N/A and are not classified as low attendance."
          />
        ) : (
          <div className="cv-card overflow-x-auto">
            <table className="cv-table w-full">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Index number</th>
                  <th>Course</th>
                  <th className="text-right">Finalized sessions</th>
                  <th className="text-right">Attended</th>
                  <th className="text-right">Missed</th>
                  <th className="text-right">
                    <button
                      type="button"
                      className="font-semibold hover:text-accent"
                      onClick={() => setLowAttendanceAscending((ascending) => !ascending)}
                    >
                      Attendance {lowAttendanceAscending ? '↑' : '↓'}
                    </button>
                  </th>
                  <th>History</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {lowStudents.map((student) => (
                  <tr key={`${student.courseId}-${student.studentId}`}>
                    <td className="font-medium text-navy">{student.studentName ?? 'Unnamed student'}</td>
                    <td className="font-mono text-xs">{student.indexNumber}</td>
                    <td>
                      {student.courseName}
                      {student.courseCode ? <span className="ml-1 font-mono text-xs text-muted">({student.courseCode})</span> : null}
                    </td>
                    <td className="text-right tabular-nums">{student.finalizedSessions}</td>
                    <td className="text-right tabular-nums">{student.sessionsAttended}</td>
                    <td className="text-right tabular-nums">{student.sessionsMissed}</td>
                    <td className={`text-right font-semibold ${attendanceTone(student.attendancePercentage)}`}>
                      {attendanceLabel(student.attendancePercentage)}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
                        onClick={() => setHistoryTarget({
                          studentId: student.studentId,
                          studentName: student.studentName ?? student.indexNumber,
                          courseId: student.courseId,
                          courseName: student.courseName,
                        })}
                      >
                        View history
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {historyTarget ? (
        <Modal
          title={`${historyTarget.studentName} · ${historyTarget.courseName}`}
          description="Finalized attendance history in this course."
          onClose={() => setHistoryTarget(null)}
        >
          {historyError ? <Notice tone="danger">{historyError}</Notice> : null}
          {historyLoading ? (
            <p className="text-sm text-muted">Loading attendance history…</p>
          ) : history.length === 0 ? (
            <p className="text-sm text-muted">No finalized attendance records were found for these filters.</p>
          ) : (
            <ul className="max-h-80 divide-y divide-line overflow-y-auto">
              {history.map((entry, index) => (
                <li key={`${entry.sessionDate}-${entry.startTime}-${index}`} className="flex items-start justify-between gap-3 py-2">
                  <div>
                    <p className="text-sm font-medium text-navy">{entry.sessionDate} · {entry.startTime}</p>
                    {entry.topic ? <p className="text-xs text-muted">{entry.topic}</p> : null}
                  </div>
                  <span className={`text-sm font-semibold capitalize ${attendanceTone(
                    entry.status === 'present' || entry.status === 'late' ? 100 : entry.status === 'absent' ? 0 : null,
                  )}`}>
                    {entry.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      ) : null}
    </div>
  );
}
