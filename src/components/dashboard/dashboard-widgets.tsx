import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  ClipboardCheck,
  Download,
  Eye,
  FileStack,
  GraduationCap,
  HardDrive,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { DonutChart } from '@/components/donut-chart';
import type {
  DashboardActivity,
  DashboardCourse,
  DashboardStorage,
  DashboardTrendPoint,
} from '@/server/services/dashboard';
import { formatDate } from '@/lib/format';

const series = [
  { key: 'materials', label: 'Materials', color: '#168568' },
  { key: 'assignments', label: 'Assignments', color: '#7A6B52' },
  { key: 'registrations', label: 'Registrations', color: '#102B25' },
  { key: 'present', label: 'Present records', color: '#168568' },
  { key: 'late', label: 'Late records', color: '#A16207' },
  { key: 'absent', label: 'Absent records', color: '#B42318' },
] as const;

function bytesLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function DashboardSection({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight text-navy sm:text-xl">{title}</h2>
          {description ? <p className="mt-1 text-sm leading-6 text-muted">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function DashboardMetric({
  label,
  value,
  hint,
  href,
  icon,
  tone = 'blue',
}: {
  label: string;
  value: string | number;
  hint?: string;
  href?: string;
  icon: ReactNode;
  tone?: 'blue' | 'violet' | 'cyan' | 'green' | 'amber';
}) {
  const toneClass: Record<typeof tone, string> = {
    blue: 'bg-accent-soft text-accent-hover',
    violet: 'bg-surface-2 text-navy',
    cyan: 'bg-accent-soft text-accent-hover',
    green: 'bg-accent-soft text-accent-hover',
    amber: 'bg-warn-soft text-warn',
  };
  const content = (
    <div className="h-full rounded-2xl border border-line bg-surface p-5 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted">{label}</p>
          <p className="mt-3 text-3xl font-semibold tracking-tight text-navy tabular-nums">{value}</p>
        </div>
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${toneClass[tone]}`}>
          {icon}
        </span>
      </div>
      {hint ? <p className="mt-4 text-xs leading-5 text-faint">{hint}</p> : null}
    </div>
  );
  return href ? (
    <Link href={href} className="block rounded-xl focus-visible:outline-offset-4">{content}</Link>
  ) : content;
}

export function QuickAction({
  href,
  label,
  description,
  icon,
}: {
  href: string;
  label: string;
  description: string;
  icon: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="group flex min-h-24 items-start gap-3 rounded-2xl border border-line bg-surface p-4 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-accent/20 hover:bg-accent-soft/30 hover:shadow-md"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-hover">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-navy">{label}</span>
        <span className="mt-1 block text-sm leading-5 text-muted">{description}</span>
      </span>
      <ArrowUpRight size={16} className="mt-1 shrink-0 text-faint transition group-hover:text-accent-hover" />
    </Link>
  );
}

export function DashboardTrendChart({
  points,
  includeRegistrations,
}: {
  points: DashboardTrendPoint[];
  includeRegistrations: boolean;
}) {
  const activeSeries = series.filter((item) => includeRegistrations || item.key !== 'registrations');
  const width = 720;
  const height = 220;
  const padding = { top: 16, right: 12, bottom: 30, left: 34 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const maxValue = Math.max(
    1,
    ...points.flatMap((point) => activeSeries.map((item) => point[item.key])),
  );
  const x = (index: number) => padding.left
    + (points.length <= 1 ? plotWidth / 2 : (index / (points.length - 1)) * plotWidth);
  const y = (value: number) => padding.top + plotHeight - (value / maxValue) * plotHeight;
  const gridLines = [0, 0.5, 1];

  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-sm sm:p-5">
      {points.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted">No course data is available for this period.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-5 gap-y-2 pb-3 text-xs">
            {activeSeries.map((item) => (
              <span key={item.key} className="inline-flex items-center gap-2 text-muted">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
                {item.label}
              </span>
            ))}
          </div>
          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="min-w-[540px] w-full"
              role="img"
              aria-label="Weekly academic activity trends"
            >
              {gridLines.map((fraction) => {
                const lineY = padding.top + plotHeight * fraction;
                return (
                  <g key={fraction}>
                    <line x1={padding.left} x2={width - padding.right} y1={lineY} y2={lineY} stroke="#D9DDD3" />
                    <text x={padding.left - 8} y={lineY + 4} textAnchor="end" fill="#64756B" fontSize="10">
                      {Math.round(maxValue * (1 - fraction))}
                    </text>
                  </g>
                );
              })}
              {activeSeries.map((item) => {
                const coordinates = points.map((point, index) => `${x(index)},${y(point[item.key])}`);
                return (
                  <g key={item.key}>
                    <polyline
                      points={coordinates.join(' ')}
                      fill="none"
                      stroke={item.color}
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                    {points.map((point, index) => (
                      <circle
                        key={`${item.key}-${point.week}`}
                        cx={x(index)}
                        cy={y(point[item.key])}
                        r="3"
                        fill={item.color}
                      >
                        <title>{`${item.label}: ${point[item.key]} · week of ${point.week}`}</title>
                      </circle>
                    ))}
                  </g>
                );
              })}
              {points.filter((_, index) => index % Math.ceil(points.length / 6) === 0).map((point) => {
                const index = points.indexOf(point);
                return (
                  <text
                    key={point.week}
                    x={x(index)}
                    y={height - 8}
                    textAnchor="middle"
                    fill="#64756B"
                    fontSize="10"
                  >
                    {point.week.slice(5)}
                  </text>
                );
              })}
            </svg>
          </div>
          <p className="mt-2 text-xs text-faint">Weekly counts. Hover a point to inspect its value.</p>
        </>
      )}
    </div>
  );
}

export function AttendanceOverview({
  attendance,
  courses,
  href,
}: {
  attendance: { present: number; absent: number; late: number; rate: number | null };
  courses: DashboardCourse[];
  href: string;
}) {
  const marked = attendance.present + attendance.absent + attendance.late;
  const courseRates = courses.filter((course) => course.attendanceRate !== null);
  return (
    <div className="grid gap-5 rounded-xl border border-line bg-surface p-5 shadow-sm sm:grid-cols-[auto_1fr] sm:items-center">
      <DonutChart
        size={152}
        thickness={18}
        ariaLabel={`${attendance.present} present, ${attendance.absent} absent, ${attendance.late} late across finalized sessions`}
        centerValue={attendance.rate === null ? '—' : `${attendance.rate}%`}
        centerLabel="attendance"
        slices={[
          { label: 'Present', value: attendance.present, color: '#168568' },
          { label: 'Late', value: attendance.late, color: '#A16207' },
          { label: 'Absent', value: attendance.absent, color: '#B42318' },
        ]}
      />
      <div className="min-w-0">
        <p className="text-sm text-muted">
          {marked > 0
            ? `${marked.toLocaleString()} attendance records from finalized sessions. Draft sessions are excluded.`
            : 'No finalized attendance records are available for this period.'}
        </p>
        <div className="mt-4 grid grid-cols-3 gap-3">
          {[
            { label: 'Present', value: attendance.present, color: 'text-accent-hover' },
            { label: 'Late', value: attendance.late, color: 'text-warn' },
            { label: 'Absent', value: attendance.absent, color: 'text-danger' },
          ].map((item) => (
            <div key={item.label} className="rounded-lg bg-surface-2/40 p-3">
              <p className="text-xs text-muted">{item.label}</p>
              <p className={`mt-1 text-xl font-semibold tabular-nums ${item.color}`}>{item.value.toLocaleString()}</p>
            </div>
          ))}
        </div>
        <Link href={href} className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-accent-hover hover:underline">
          Open attendance analytics <ArrowUpRight size={14} />
        </Link>
      </div>
      {courseRates.length > 0 ? (
        <div className="sm:col-span-2">
          <h3 className="text-sm font-semibold text-navy">Attendance by course</h3>
          <div className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {courseRates.slice(0, 6).map((course) => (
              <div key={course.id} className="min-w-0">
                <div className="mb-1 flex items-center justify-between gap-3 text-xs">
                  <span className="truncate text-muted">{course.code ?? course.name}</span>
                  <span className="shrink-0 font-semibold tabular-nums text-navy">{course.attendanceRate}%</span>
                </div>
                <div
                  className="h-2 overflow-hidden rounded-full bg-surface"
                  role="img"
                  aria-label={`${course.name}: ${course.attendanceRate}% attendance`}
                >
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{ width: `${course.attendanceRate}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
          {courseRates.length > 6 ? (
            <p className="mt-2 text-xs text-faint">Showing six courses. Open attendance analytics for the full comparison.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function DashboardStorageCard({ storage }: { storage: DashboardStorage }) {
  const available = storage.status === 'available' && storage.bytes !== null;
  return (
    <div className="rounded-xl border border-line bg-surface p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-navy">Storage usage</h3>
          <p className="mt-1 text-xs text-muted">
            {storage.source === 'supabase'
              ? 'Measured from Supabase Storage metadata'
              : storage.source === 'local'
                ? 'Measured from local storage metadata'
                : 'No assigned course storage'}
          </p>
        </div>
        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent-soft text-accent-hover">
          <HardDrive size={19} />
        </span>
      </div>
      {available ? (
        <>
          <p className="mt-5 text-3xl font-semibold tracking-tight text-navy">
            {storage.bytes === null ? '—' : bytesLabel(storage.bytes)}
          </p>
          <p className="mt-1 text-sm text-muted">{storage.fileCount?.toLocaleString() ?? '—'} stored files</p>
          <p className="mt-4 rounded-lg bg-surface px-3 py-2 text-xs text-muted">
            Storage quota is not exposed by the configured provider, so usage percentage and remaining capacity are unavailable.
          </p>
          <div className="mt-4 space-y-2">
            {storage.bucketBreakdown.map((bucket) => (
              <div key={bucket.name} className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate text-muted">{bucket.name}</span>
                <span className="shrink-0 font-medium text-navy">
                  {bucket.bytes === null ? 'Metadata unavailable' : bytesLabel(bucket.bytes)}
                </span>
              </div>
            ))}
          </div>
          {storage.missingMetadata > 0 ? (
            <p className="mt-3 text-xs text-warn">
              Size metadata is missing for {storage.missingMetadata} object(s); totals are not presented as complete.
            </p>
          ) : null}
          {storage.unresolvedReferences > 0 ? (
            <p className="mt-2 text-xs text-warn">
              {storage.unresolvedReferences} database file reference(s) could not be matched to a stored object.
            </p>
          ) : null}
        </>
      ) : (
        <p className="mt-5 rounded-lg bg-warn-soft p-3 text-sm text-warn" role="status">
          Storage information is currently unavailable. No usage total is assumed.
        </p>
      )}
      {storage.status === 'available' && storage.largestFiles.length > 0 ? (
        <div className="mt-5 border-t border-line pt-4">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Largest files</h4>
          <ul className="mt-2 space-y-2">
            {storage.largestFiles.map((file, index) => (
              <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-navy">
                  {file.name}
                  {file.courseName ? <span className="ml-1 text-xs text-faint">· {file.courseName}</span> : null}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted">{bytesLabel(file.bytes)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function DashboardCourses({ courses }: { courses: DashboardCourse[] }) {
  if (courses.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-line-strong bg-surface p-8 text-center">
        <GraduationCap className="mx-auto text-faint" size={24} />
        <p className="mt-2 font-medium text-navy">No courses in this view</p>
        <p className="mt-1 text-sm text-muted">Choose another academic period or check your course assignments.</p>
      </div>
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {courses.slice(0, 6).map((course) => (
        <Link
          href={`/courses/${course.id}`}
          key={course.id}
          className="group rounded-xl border border-line bg-surface p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-accent/20 hover:shadow-md"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold uppercase tracking-wide text-accent-hover">
                {course.code ?? 'Course'}
              </p>
              <h3 className="mt-1 line-clamp-2 font-semibold text-navy group-hover:text-accent-hover">{course.name}</h3>
            </div>
            <ArrowUpRight size={16} className="shrink-0 text-faint group-hover:text-accent-hover" />
          </div>
          <p className="mt-2 text-xs text-muted">
            {course.academicYear} · Semester {course.semester}
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2 border-t border-line pt-3 text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted">
              <FileStack size={14} /> {course.materials} materials
            </span>
            <span className="inline-flex items-center gap-1.5 text-muted">
              <ClipboardCheck size={14} /> {course.assignments} upcoming
            </span>
            {course.finalizedSessions > 0 ? (
              <span className="col-span-2 inline-flex items-center gap-1.5 text-muted">
                <CalendarDays size={14} /> {course.finalizedSessions} finalized sessions
                {course.attendanceRate === null ? '' : ` · ${course.attendanceRate}% attendance`}
              </span>
            ) : null}
            {course.students > 0 ? (
              <span className="col-span-2 inline-flex items-center gap-1.5 text-muted">
                <Users size={14} /> {course.students} enrolled students
              </span>
            ) : null}
          </div>
        </Link>
      ))}
    </div>
  );
}

export function DashboardActivityList({ activity }: { activity: DashboardActivity[] }) {
  if (activity.length === 0) {
    return <p className="rounded-xl border border-line bg-surface p-5 text-sm text-muted">No recent course activity to show.</p>;
  }
  const iconFor = {
    material: <BookOpen size={16} />,
    assignment: <ClipboardCheck size={16} />,
    attendance: <CalendarDays size={16} />,
    admin: <ShieldCheck size={16} />,
    view: <Eye size={16} />,
    bookmark: <BookOpen size={16} />,
    download: <Download size={16} />,
  };
  const actionLabel: Partial<Record<DashboardActivity['kind'], string>> = {
    view: 'Viewed',
    bookmark: 'Bookmarked',
    download: 'Downloaded',
  };
  return (
    <ol className="divide-y divide-line rounded-xl border border-line bg-surface shadow-sm">
      {activity.map((item) => (
        <li key={item.id}>
          <Link href={item.href} className="flex items-start gap-3 p-4 transition hover:bg-surface">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-hover">
              {iconFor[item.kind]}
            </span>
            <span className="min-w-0 flex-1">
              {actionLabel[item.kind] ? (
                <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-accent-hover">
                  {actionLabel[item.kind]}
                </span>
              ) : null}
              <span className="block font-medium text-navy">{item.title}</span>
              <span className="mt-0.5 block text-xs text-muted">{item.detail}</span>
            </span>
            <time className="shrink-0 text-xs text-faint" dateTime={item.occurredAt}>
              {formatDate(item.occurredAt)}
            </time>
          </Link>
        </li>
      ))}
    </ol>
  );
}
