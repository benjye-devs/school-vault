import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowUpRight,
  Bookmark,
  BookOpen,
  CalendarCheck,
  ClipboardList,
  FileCheck2,
  FileClock,
  GraduationCap,
  Users,
} from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { listMaterials, listOwnSubmissions } from '@/server/services/materials';
import { listRequests } from '@/server/services/requests';
import { getAdminStats, listAuditLogs } from '@/server/services/admin';
import { listUpcomingAssignments } from '@/server/services/assignments';
import { getStudentAttendance } from '@/server/services/attendance';
import { getDashboardInsights, getDashboardStorage } from '@/server/services/dashboard';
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
import { formatDate, roleLabel, semesterLabel } from '@/lib/format';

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
  ] = await Promise.all([
    getDashboardInsights(actor, { days, academicYear, semester }),
    isAdmin ? getAdminStats(actor) : Promise.resolve(null),
    isAdmin || isRep ? listOwnSubmissions(actor) : Promise.resolve([]),
    listRequests(actor, {}),
    listUpcomingAssignments(actor, 20),
    listMaterials(actor, { bookmarkedOnly: true, pageSize: 1 }),
    listMaterials(actor, { pageSize: 50 }),
    actor.role === 'student' ? getStudentAttendance(actor) : Promise.resolve(null),
    isAdmin ? listAuditLogs(actor, { pageSize: 8 }) : Promise.resolve(null),
  ]);
  const storage = isAdmin || isRep
    ? await getDashboardStorage(actor)
    : null;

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
      { href: '/timetable', label: 'View timetable', description: 'Check the class schedule', icon: <CalendarCheck size={18} /> },
      { href: '/admin/courses', label: 'Manage courses', description: 'Review academic offerings', icon: <GraduationCap size={18} /> },
    ]
    : isRep
      ? [
        { href: '/upload', label: 'Upload material', description: 'Share course resources', icon: <BookOpen size={18} /> },
        { href: '/assignments/manage', label: 'Manage assignments', description: 'Set work for your courses', icon: <ClipboardList size={18} /> },
        { href: '/attendance/new', label: 'New attendance session', description: 'Open class check-in', icon: <CalendarCheck size={18} /> },
        { href: '/materials', label: 'Browse materials', description: 'Open the learning library', icon: <BookOpen size={18} /> },
        { href: '/timetable', label: 'View timetable', description: 'Check the class schedule', icon: <CalendarCheck size={18} /> },
        { href: '/courses', label: 'Your courses', description: 'View assigned courses', icon: <GraduationCap size={18} /> },
      ]
      : [
        { href: '/requests', label: 'Request material', description: 'Ask for missing resources', icon: <FileClock size={18} /> },
        { href: '/assignments', label: 'Assignments', description: 'Review upcoming course work', icon: <ClipboardList size={18} /> },
        { href: '/attendance', label: 'Attendance', description: 'Review your class record', icon: <CalendarCheck size={18} /> },
        { href: '/materials', label: 'Browse materials', description: 'Explore course resources', icon: <BookOpen size={18} /> },
        { href: '/timetable', label: 'View timetable', description: 'Check the class schedule', icon: <CalendarCheck size={18} /> },
        { href: '/bookmarks', label: 'Bookmarks', description: 'Open your saved materials', icon: <Bookmark size={18} /> },
      ];

  return (
    <div className="space-y-9 pb-10">
      <section className="relative overflow-hidden rounded-2xl bg-[#14233f] px-5 py-7 text-white shadow-sm sm:px-8 sm:py-9">
        <div className="relative z-10 max-w-3xl">
          <p className="text-sm font-medium text-blue-200">{roleName} dashboard</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Welcome back, {greetingName}
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-200 sm:text-base">
            {isAdmin
              ? 'A clear view of ClassVault activity, academic engagement and platform operations.'
              : isRep
                ? 'Your courses, learning resources and attendance activity in one place.'
                : 'Your courses, upcoming work and personal academic progress in one place.'}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3 text-xs text-slate-200">
            <span className="rounded-full border border-white/20 px-3 py-1.5">{roleName}</span>
            {actor.role !== 'student' && yearOptions[0] ? (
              <span className="rounded-full border border-white/20 px-3 py-1.5">
                Current course year: {yearOptions[0]}
              </span>
            ) : null}
            {actor.role === 'student' && studentAttendance && studentAttendance.stats.attendancePercentage !== null ? (
              <span className="rounded-full border border-white/20 px-3 py-1.5">
                Attendance: {studentAttendance.stats.attendancePercentage}%
              </span>
            ) : null}
          </div>
          <Link
            href={isAdmin || isRep ? '/upload' : '/assignments'}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-[#14233f] transition hover:bg-blue-50"
          >
            {isAdmin || isRep ? 'Upload course material' : 'View upcoming assignments'}
            <ArrowUpRight size={16} />
          </Link>
        </div>
        <div aria-hidden="true" className="absolute -right-12 -top-20 h-72 w-72 rounded-full border border-white/10" />
        <div aria-hidden="true" className="absolute -right-2 -top-10 h-52 w-52 rounded-full border border-white/10" />
      </section>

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
          <form method="get" className="flex flex-wrap items-end gap-2 rounded-lg border border-line bg-white p-2">
            <label className="text-xs text-muted">
              Date range
              <select name="days" defaultValue={String(days)} className="ml-2 rounded-md border border-line-strong bg-white px-2 py-1.5 text-xs text-navy">
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="180">180 days</option>
              </select>
            </label>
            <label className="text-xs text-muted">
              Academic year
              <select name="academicYear" defaultValue={academicYear ?? ''} className="ml-2 max-w-36 rounded-md border border-line-strong bg-white px-2 py-1.5 text-xs text-navy">
                <option value="">All years</option>
                {yearOptions.map((year) => <option key={year} value={year}>{year}</option>)}
              </select>
            </label>
            <label className="text-xs text-muted">
              Semester
              <select name="semester" defaultValue={semester ? String(semester) : ''} className="ml-2 rounded-md border border-line-strong bg-white px-2 py-1.5 text-xs text-navy">
                <option value="">All</option>
                {semesterOptions.map((item) => <option key={item} value={item}>{semesterLabel(item)}</option>)}
              </select>
            </label>
            <button type="submit" className="rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800">
              Apply
            </button>
          </form>
        }
      >
        <DashboardTrendChart points={dashboard.trends} includeRegistrations={isAdmin} />
      </DashboardSection>

      <DashboardSection
        title={isAdmin ? 'Platform attendance' : isRep ? 'Course attendance' : 'My attendance'}
        description="Present, late and absent records from finalized sessions only."
        action={
          <Link href={actor.role === 'student' ? '/attendance' : '/attendance/analytics'} className="text-sm font-medium text-blue-700 hover:underline">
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
        action={<Link href="/courses" className="text-sm font-medium text-blue-700 hover:underline">Browse courses</Link>}
      >
        <DashboardCourses courses={dashboard.courses} />
      </DashboardSection>

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1.35fr)_minmax(18rem,0.65fr)]">
        <DashboardSection
          title="Recent activity"
          description={isAdmin ? 'Recent administrative events from the audit log.' : 'Recent materials, assignments and attendance in your course scope.'}
          action={isAdmin
            ? <Link href="/admin/audit-logs" className="text-sm font-medium text-blue-700 hover:underline">Activity log</Link>
            : undefined}
        >
          <DashboardActivityList activity={activity} />
        </DashboardSection>

        <DashboardSection
          title={isAdmin || isRep ? 'Recent uploads' : 'Recently shared'}
          description="Learning materials you can access."
          action={<Link href="/materials" className="text-sm font-medium text-blue-700 hover:underline">Browse all</Link>}
        >
          {scopedMaterials.length > 0
            ? <MaterialList materials={scopedMaterials.slice(0, 5)} />
            : <div className="rounded-xl border border-line bg-white p-5 text-sm text-muted">No materials are available in this course scope yet.</div>}
        </DashboardSection>
      </div>

      <DashboardSection
        title={isAdmin || isRep ? 'Upcoming assignments' : 'Assignments due soon'}
        description="Published assignments with upcoming due dates."
        action={<Link href="/assignments" className="text-sm font-medium text-blue-700 hover:underline">View assignments</Link>}
      >
        {scopedAssignments.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {scopedAssignments.slice(0, 6).map((assignment) => (
              <Link key={assignment.id} href={`/assignments/${assignment.id}`} className="rounded-xl border border-line bg-white p-4 shadow-sm transition hover:border-blue-200 hover:shadow-md">
                <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">{assignment.courseCode ?? assignment.courseName}</p>
                <p className="mt-2 font-semibold text-navy">{assignment.title}</p>
                <p className="mt-2 text-xs text-muted">{assignment.courseName}</p>
                <p className="mt-3 text-xs text-faint">Due {formatDate(assignment.dueOn)}</p>
              </Link>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-line bg-white p-5 text-sm text-muted">No upcoming published assignments.</div>
        )}
      </DashboardSection>
    </div>
  );
}
