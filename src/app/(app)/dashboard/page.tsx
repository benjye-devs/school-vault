import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowUpRight,
  Bookmark,
  BookOpen,
  CalendarCheck,
  CalendarClock,
  ClipboardList,
  FileCheck2,
  FileClock,
  Flame,
  GraduationCap,
  Users,
} from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { withActorSession } from '@/server/db/client';
import { listMaterials, listOwnSubmissions } from '@/server/services/materials';
import { listRequests } from '@/server/services/requests';
import { getAdminStats, listAuditLogs } from '@/server/services/admin';
import { listUpcomingAssignments } from '@/server/services/assignments';
import { getStudentAttendance } from '@/server/services/attendance';
import { getDashboardInsights, getDashboardStorage } from '@/server/services/dashboard';
import { getPersonalTimetable } from '@/server/services/student-timetables';
import { ContinueReadingCard } from '@/components/continue-reading-card';
import { attendanceStreak } from '@/lib/attendance-streak';
import {
  AttendanceOverview,
  DashboardActivityList,
  DashboardCourses,
  DashboardMetric,
  DashboardSection,
  DashboardStorageCard,
  DashboardTrendChart,
  QuickAction,
} from '@/components/dashboard/dashboard-widgets';
import { MaterialList } from '@/components/material-card';
import { DashboardFilters } from '@/components/dashboard/dashboard-filters';
import { LiveRefresh } from '@/components/live-refresh';
import { formatDate, roleLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Dashboard' };

type DashboardSearchParams = {
  days?: string;
  academicYear?: string;
  semester?: string;
};

function parseDays(value?: string): number {
  const parsed = Number(value);
  return parsed === 30 || parsed === 180 ? parsed : 90;
}

function parseSemester(value?: string): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 3 ? parsed : undefined;
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<DashboardSearchParams>;
}) {
  const [actor, params] = await Promise.all([requirePageActor(), searchParams]);
  const isAdmin = actor.role === 'admin';
  const isRep = actor.role === 'course_rep';
  const days = parseDays(params.days);
  const semester = parseSemester(params.semester);
  const academicYear = params.academicYear?.trim() || undefined;

  const [
    dashboard,
    adminStats,
    submissions,
    requests,
    assignments,
    bookmarks,
    latestMaterials,
    studentAttendance,
    adminActivity,
    storage,
    personalTimetable,
  ] = await withActorSession(actor.id, () =>
    Promise.all([
    getDashboardInsights(actor, { days, academicYear, semester }),
    isAdmin ? getAdminStats(actor) : Promise.resolve(null),
    isAdmin || isRep ? listOwnSubmissions(actor) : Promise.resolve([]),
    listRequests(actor, {}),
    listUpcomingAssignments(actor, 20),
    listMaterials(actor, { bookmarkedOnly: true, pageSize: 1 }),
    listMaterials(actor, { pageSize: 12 }),
    actor.role === 'student' ? getStudentAttendance(actor) : Promise.resolve(null),
    isAdmin ? listAuditLogs(actor, { pageSize: 8 }) : Promise.resolve(null),
    isAdmin || isRep ? getDashboardStorage(actor) : Promise.resolve(null),
    actor.role !== 'admin'
      ? getPersonalTimetable(actor).catch(() => null)
      : Promise.resolve(null),
    ]),
  );

  const approvedMaterials = dashboard.courses.reduce((total, course) => total + course.materials, 0);
  const activeAssignments = dashboard.courses.reduce((total, course) => total + course.assignments, 0);
  const courseEnrollments = dashboard.courses.reduce((total, course) => total + course.students, 0);
  const scopedCourseIds = new Set(dashboard.courses.map((course) => course.id));
  const scopedAssignments = assignments.filter((assignment) => scopedCourseIds.has(assignment.courseId));
  const scopedMaterials = latestMaterials.items.filter((material) => scopedCourseIds.has(material.courseId));
  const scopedSubmissions = submissions.filter((material) => scopedCourseIds.has(material.courseId));
  const pendingMaterials = scopedSubmissions.filter((material) => material.status === 'pending').length;
  const activity = adminActivity
    ? adminActivity.items.map((entry) => ({
      id: entry.id,
      kind: 'admin' as const,
      title: entry.action.replace(/[._]/g, ' '),
      detail: `${entry.actorName ?? 'Administrator'} · ${entry.entityType ?? 'administrative action'}`,
      href: '/admin/audit-logs',
      occurredAt: entry.createdAt,
    }))
    : dashboard.activity;
  const yearOptions = dashboard.academicYears;
  const semesterOptions = dashboard.semesters;
  const roleName = roleLabel(actor.role);
  const greetingName = actor.displayName ?? actor.indexNumber;

  const quickActions = isAdmin
    ? [
      { href: '/upload', label: 'Upload material', description: 'Add learning resources', icon: <BookOpen size={18} /> },
      { href: '/assignments/manage', label: 'Manage assignments', description: 'Publish course work', icon: <ClipboardList size={18} /> },
      { href: '/attendance', label: 'Attendance', description: 'Manage class sessions', icon: <CalendarCheck size={18} /> },
      { href: '/materials', label: 'Browse materials', description: 'Open the learning library', icon: <BookOpen size={18} /> },
      { href: '/timetable/published', label: 'View timetable', description: 'Check the class schedule', icon: <CalendarCheck size={18} /> },
      { href: '/admin/courses', label: 'Manage courses', description: 'Review academic offerings', icon: <GraduationCap size={18} /> },
    ]
    : isRep
      ? [
        { href: '/upload', label: 'Upload material', description: 'Share course resources', icon: <BookOpen size={18} /> },
        { href: '/assignments/manage', label: 'Manage assignments', description: 'Set work for your courses', icon: <ClipboardList size={18} /> },
        { href: '/attendance/new', label: 'New attendance session', description: 'Open class check-in', icon: <CalendarCheck size={18} /> },
        { href: '/materials', label: 'Browse materials', description: 'Open the learning library', icon: <BookOpen size={18} /> },
        { href: '/timetable/published', label: 'View timetable', description: 'Check the class schedule', icon: <CalendarCheck size={18} /> },
        { href: '/courses', label: 'Your courses', description: 'View assigned courses', icon: <GraduationCap size={18} /> },
      ]
      : [
        { href: '/requests', label: 'Request material', description: 'Ask for missing resources', icon: <FileClock size={18} /> },
        { href: '/assignments', label: 'Assignments', description: 'Review upcoming course work', icon: <ClipboardList size={18} /> },
        { href: '/attendance', label: 'Attendance', description: 'Review your class record', icon: <CalendarCheck size={18} /> },
        { href: '/materials', label: 'Browse materials', description: 'Explore course resources', icon: <BookOpen size={18} /> },
        { href: '/timetable/published', label: 'View timetable', description: 'Check the class schedule', icon: <CalendarCheck size={18} /> },
        { href: '/bookmarks', label: 'Bookmarks', description: 'Open your saved materials', icon: <Bookmark size={18} /> },
      ];

  // ---- Today strip data --------------------------------------------------
  // Server time is UTC, which matches Ghana (GMT) for student-facing times.
  const now = new Date();
  const nowHM = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
  const todayIndex = now.getUTCDay() === 0 ? 6 : now.getUTCDay() - 1; // Mon=0 … Sun=6
  const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const ttEntries = (personalTimetable?.entries ?? [])
    .map((e) => ({ ...e, start: e.startTime.slice(0, 5), end: e.endTime.slice(0, 5) }))
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.start.localeCompare(b.start));
  let nextClass: (typeof ttEntries)[number] | null = null;
  let nextClassWhen = '';
  for (let offset = 0; offset < 7 && !nextClass; offset += 1) {
    const dayIdx = (todayIndex + offset) % 7;
    const dayEntries = ttEntries.filter((e) => e.dayOfWeek === dayIdx);
    const upcoming =
      offset === 0 ? dayEntries.find((e) => e.end > nowHM) : dayEntries[0];
    if (upcoming) {
      nextClass = upcoming;
      nextClassWhen =
        offset === 0
          ? upcoming.start <= nowHM
            ? 'Now in session'
            : 'Later today'
          : offset === 1
            ? 'Tomorrow'
            : DAY_NAMES[dayIdx];
    }
  }

  const todayISO = now.toISOString().slice(0, 10);
  const nextAssignment = assignments.find((a) => a.dueOn >= todayISO) ?? assignments[0] ?? null;
  const daysUntilDue = nextAssignment
    ? Math.round(
        (new Date(`${nextAssignment.dueOn.slice(0, 10)}T00:00:00Z`).getTime() -
          new Date(`${todayISO}T00:00:00Z`).getTime()) /
          86_400_000,
      )
    : null;

  const attendancePct = studentAttendance?.stats.attendancePercentage ?? null;
  const streak = studentAttendance ? attendanceStreak(studentAttendance.history) : 0;
  const ringR = 26;
  const ringC = 2 * Math.PI * ringR;

  return (
    <div className="space-y-8 pb-8">
      <section className="relative overflow-hidden rounded-3xl border border-navy/10 bg-navy px-6 py-8 text-white shadow-sm sm:px-8 sm:py-10">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(22,133,104,0.28),transparent_42%),radial-gradient(circle_at_bottom_left,rgba(220,233,222,0.12),transparent_35%)]" />
        <div className="relative z-10 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-accent-soft/80">{roleName} workspace</p>
            <h1 className="mt-3 font-display text-4xl font-semibold tracking-tight text-white sm:text-5xl">
              Welcome back, {greetingName}
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-white/78 sm:text-base">
              {isAdmin
                ? 'Monitor ClassVault activity, academic engagement, and platform operations from one clear workspace.'
                : isRep
                  ? 'Track your courses, learning resources, attendance, and course activity in one place.'
                  : 'Stay on top of your courses, materials, assignments, and attendance in a calm academic workspace.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2.5 text-xs text-white/75">
              <LiveRefresh
                intervalMs={60_000}
                eventNames={['classvault:notifications', 'classvault:attendance']}
                label="Dashboard live"
              />
              <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5">{roleName}</span>
              {actor.role !== 'student' && yearOptions[0] ? (
                <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5">
                  Academic year: {yearOptions[0]}
                </span>
              ) : null}
              {actor.role === 'student' && studentAttendance?.stats.attendancePercentage !== null && studentAttendance ? (
                <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5">
                  Attendance: {studentAttendance.stats.attendancePercentage}%
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href={isAdmin || isRep ? '/upload' : '/assignments'}
              className="inline-flex items-center gap-2 rounded-xl bg-surface px-4 py-2.5 text-sm font-semibold text-navy transition hover:bg-surface-2"
            >
              {isAdmin || isRep ? 'Upload material' : 'View assignments'}
              <ArrowUpRight size={16} />
            </Link>
            <Link
              href="/courses"
              className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/10"
            >
              Browse courses
            </Link>
          </div>
        </div>
      </section>

      <section aria-label="Today at a glance" className="grid gap-3 sm:grid-cols-3">
        <Link
          href="/my-timetable"
          className="group cv-card flex items-center gap-4 p-4 transition duration-200 hover:-translate-y-0.5 hover:border-accent/25 hover:shadow-md sm:p-5"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <CalendarClock size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-accent-hover">
              {nextClass ? nextClassWhen : 'Timetable'}
            </span>
            <span className="mt-0.5 block truncate text-[15px] font-semibold text-navy group-hover:text-accent-hover">
              {nextClass ? nextClass.courseTitle : 'No upcoming classes'}
            </span>
            <span className="mt-0.5 block truncate text-xs text-muted">
              {nextClass
                ? `${nextClass.start} – ${nextClass.end}${nextClass.venue ? ` · ${nextClass.venue}` : ''}`
                : 'The official timetable is shown for everyone'}
            </span>
          </span>
          <ArrowUpRight size={16} className="shrink-0 text-faint transition group-hover:text-accent" />
        </Link>

        <Link
          href={nextAssignment ? `/assignments/${nextAssignment.id}` : '/assignments'}
          className="group cv-card flex items-center gap-4 p-4 transition duration-200 hover:-translate-y-0.5 hover:border-accent/25 hover:shadow-md sm:p-5"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <ClipboardList size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-accent-hover">
              {nextAssignment ? 'Due soon' : 'Assignments'}
            </span>
            <span className="mt-0.5 block truncate text-[15px] font-semibold text-navy group-hover:text-accent-hover">
              {nextAssignment ? nextAssignment.title : 'Nothing due'}
            </span>
            <span className="mt-0.5 block truncate text-xs text-muted">
              {nextAssignment
                ? `${nextAssignment.courseName}${
                    daysUntilDue === null
                      ? ''
                      : daysUntilDue < 0
                        ? ' · overdue'
                        : daysUntilDue === 0
                          ? ' · due today'
                          : daysUntilDue === 1
                            ? ' · due tomorrow'
                            : ` · in ${daysUntilDue} days`
                  }`
                : 'You are all caught up'}
            </span>
          </span>
          <ArrowUpRight size={16} className="shrink-0 text-faint transition group-hover:text-accent" />
        </Link>

        <Link
          href="/attendance"
          className="group cv-card flex items-center gap-4 p-4 transition duration-200 hover:-translate-y-0.5 hover:border-accent/25 hover:shadow-md sm:p-5"
        >
          {attendancePct !== null ? (
            <span className="relative h-14 w-14 shrink-0" aria-hidden="true">
              <svg viewBox="0 0 64 64" className="h-14 w-14 -rotate-90">
                <circle cx="32" cy="32" r={ringR} fill="none" strokeWidth="6" stroke="var(--color-surface-2)" />
                <circle
                  cx="32"
                  cy="32"
                  r={ringR}
                  fill="none"
                  strokeWidth="6"
                  strokeLinecap="round"
                  stroke="var(--color-accent)"
                  strokeDasharray={ringC}
                  strokeDashoffset={ringC - (Math.min(100, attendancePct) / 100) * ringC}
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center text-[11px] font-bold text-navy">
                {Math.round(attendancePct)}%
              </span>
            </span>
          ) : (
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <CalendarCheck size={20} />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-accent-hover">
              Attendance
            </span>
            <span className="mt-0.5 block truncate text-[15px] font-semibold text-navy group-hover:text-accent-hover">
              {attendancePct !== null ? `${Math.round(attendancePct)}% present` : `${dashboard.courses.length} courses`}
            </span>
            <span className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted">
              {attendancePct !== null ? (
                <>
                  <span className="truncate">
                    {`${studentAttendance?.stats.presentCount ?? 0} of ${studentAttendance?.stats.totalFinalizedSessions ?? 0} sessions attended`}
                  </span>
                  {streak >= 2 ? (
                    <span className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-accent-hover">
                      <Flame size={12} aria-hidden="true" />
                      {streak}-class streak
                    </span>
                  ) : null}
                </>
              ) : (
                'View your course activity'
              )}
            </span>
          </span>
          <ArrowUpRight size={16} className="shrink-0 text-faint transition group-hover:text-accent" />
        </Link>
      </section>

      <ContinueReadingCard />

      <DashboardSection
        title="Overview"
        description={isAdmin ? 'Current platform totals from ClassVault records.' : 'A snapshot of the academic activity available to you.'}
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {isAdmin && adminStats ? (
            <>
              <DashboardMetric label="Student accounts" value={adminStats.students} hint="All student profiles" href="/admin/students" icon={<Users size={19} />} />
              <DashboardMetric label="Active courses" value={adminStats.activeCourses} href="/admin/courses" icon={<GraduationCap size={19} />} tone="violet" />
              <DashboardMetric label="Approved materials" value={adminStats.approvedMaterials} href="/admin/materials" icon={<FileCheck2 size={19} />} tone="green" />
              <DashboardMetric label="Pending submissions" value={adminStats.pendingMaterials} hint="Awaiting review" href="/admin/uploads" icon={<FileClock size={19} />} tone="amber" />
              <DashboardMetric label="Pending registrations" value={adminStats.pendingRegistrations} href="/admin/registrations" icon={<Users size={19} />} tone="cyan" />
              <DashboardMetric label="Active assignments" value={activeAssignments} href="/assignments" icon={<ClipboardList size={19} />} tone="violet" />
              <DashboardMetric label="Overall attendance" value={dashboard.attendance.rate === null ? '—' : `${dashboard.attendance.rate}%`} hint="Finalized sessions in active courses" href="/attendance/analytics" icon={<CalendarCheck size={19} />} tone="green" />
              <DashboardMetric label="Open requests" value={adminStats.openRequests} href="/admin/requests" icon={<FileClock size={19} />} tone="amber" />
            </>
          ) : isRep ? (
            <>
              <DashboardMetric label="Assigned courses" value={dashboard.courses.length} href="/courses" icon={<GraduationCap size={19} />} tone="violet" />
              <DashboardMetric label="Course enrollments" value={courseEnrollments} hint="May include a student in multiple courses" href="/attendance" icon={<Users size={19} />} />
              <DashboardMetric label="Course materials" value={approvedMaterials} href="/materials" icon={<BookOpen size={19} />} tone="green" />
              <DashboardMetric label="Upcoming assignments" value={activeAssignments} href="/assignments" icon={<ClipboardList size={19} />} tone="violet" />
              <DashboardMetric label="Attendance rate" value={dashboard.attendance.rate === null ? '—' : `${dashboard.attendance.rate}%`} hint="Finalized sessions only" href="/attendance/analytics" icon={<CalendarCheck size={19} />} tone="green" />
              <DashboardMetric label="Pending uploads" value={pendingMaterials} href="/submissions" icon={<FileClock size={19} />} tone="amber" />
            </>
          ) : (
            <>
              <DashboardMetric label="My courses" value={dashboard.courses.length} href="/courses" icon={<GraduationCap size={19} />} tone="violet" />
              <DashboardMetric label="Available materials" value={approvedMaterials} href="/materials" icon={<BookOpen size={19} />} tone="green" />
              <DashboardMetric label="Upcoming assignments" value={activeAssignments} href="/assignments" icon={<ClipboardList size={19} />} tone="violet" />
              <DashboardMetric
                label="Attendance rate"
                value={studentAttendance?.stats.attendancePercentage === null || !studentAttendance
                  ? '—'
                  : `${studentAttendance.stats.attendancePercentage}%`}
                hint="Finalized sessions only"
                href="/attendance"
                icon={<CalendarCheck size={19} />}
                tone="green"
              />
              <DashboardMetric label="Bookmarked materials" value={bookmarks.total} href="/bookmarks" icon={<Bookmark size={19} />} tone="cyan" />
              <DashboardMetric label="Open requests" value={requests.total} href="/requests" icon={<FileClock size={19} />} tone="amber" />
            </>
          )}
        </div>
      </DashboardSection>

      <DashboardSection
        title="Academic activity"
        description="Weekly activity from records visible to your account."
        action={
          <DashboardFilters
            days={days}
            academicYear={academicYear}
            semester={semester}
            academicYears={yearOptions}
            semesters={semesterOptions}
          />
        }
      >
        <DashboardTrendChart points={dashboard.trends} includeRegistrations={isAdmin} />
      </DashboardSection>

      <DashboardSection
        title={isAdmin ? 'Platform attendance' : isRep ? 'Course attendance' : 'My attendance'}
        description="Present, late and absent records from finalized sessions only."
        action={
          <Link href={actor.role === 'student' ? '/attendance' : '/attendance/analytics'} className="text-sm font-medium text-accent-hover hover:underline">
            View details <ArrowUpRight size={14} className="inline" />
          </Link>
        }
      >
        <AttendanceOverview
          attendance={actor.role === 'student' && studentAttendance
            ? {
              present: studentAttendance.stats.presentCount,
              absent: studentAttendance.stats.absentCount,
              late: studentAttendance.stats.lateCount,
              rate: studentAttendance.stats.attendancePercentage,
            }
            : dashboard.attendance}
          courses={dashboard.courses}
          href={actor.role === 'student' ? '/attendance' : '/attendance/analytics'}
        />
      </DashboardSection>

      {storage ? (
        <DashboardSection
          title="Storage analytics"
          description={isAdmin
            ? 'Measured object metadata for the configured ClassVault storage bucket.'
            : 'Measured files linked to the courses assigned to you.'}
        >
          <DashboardStorageCard storage={storage} />
        </DashboardSection>
      ) : null}

      <DashboardSection title="Quick actions" description="Jump directly to the tools you use most.">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {quickActions.map((action) => <QuickAction key={action.href} {...action} />)}
        </div>
      </DashboardSection>

      <DashboardSection
        title={isAdmin ? 'Active courses' : isRep ? 'Your courses' : 'My courses'}
        description="Course information and activity are limited to the academic period selected above."
        action={<Link href="/courses" className="text-sm font-medium text-accent-hover hover:underline">Browse courses</Link>}
      >
        <DashboardCourses courses={dashboard.courses} />
      </DashboardSection>

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1.35fr)_minmax(18rem,0.65fr)]">
        <DashboardSection
          title="Recent activity"
          description={isAdmin ? 'Recent administrative events from the audit log.' : 'Recent materials, assignments and attendance in your course scope.'}
          action={isAdmin
            ? <Link href="/admin/audit-logs" className="text-sm font-medium text-accent-hover hover:underline">Activity log</Link>
            : undefined}
        >
          <DashboardActivityList activity={activity} />
        </DashboardSection>

        <DashboardSection
          title={isAdmin || isRep ? 'Recent uploads' : 'Recently shared'}
          description="Learning materials you can access."
          action={<Link href="/materials" className="text-sm font-medium text-accent-hover hover:underline">Browse all</Link>}
        >
          {scopedMaterials.length > 0
            ? <MaterialList materials={scopedMaterials.slice(0, 5)} />
            : <div className="rounded-xl border border-line bg-surface p-5 text-sm text-muted">No materials are available in this course scope yet.</div>}
        </DashboardSection>
      </div>

      <DashboardSection
        title={isAdmin || isRep ? 'Upcoming assignments' : 'Assignments due soon'}
        description="Published assignments with upcoming due dates."
        action={<Link href="/assignments" className="text-sm font-medium text-accent-hover hover:underline">View assignments</Link>}
      >
        {scopedAssignments.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {scopedAssignments.slice(0, 6).map((assignment) => (
              <Link key={assignment.id} href={`/assignments/${assignment.id}`} className="rounded-xl border border-line bg-surface p-4 shadow-sm transition hover:border-accent/20 hover:shadow-md">
                <p className="text-xs font-semibold uppercase tracking-wide text-accent-hover">{assignment.courseCode ?? assignment.courseName}</p>
                <p className="mt-2 font-semibold text-navy">{assignment.title}</p>
                <p className="mt-2 text-xs text-muted">{assignment.courseName}</p>
                <p className="mt-3 text-xs text-faint">Due {formatDate(assignment.dueOn)}</p>
              </Link>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-line bg-surface p-5 text-sm text-muted">No upcoming published assignments.</div>
        )}
      </DashboardSection>
    </div>
  );
}
