import type { Metadata } from 'next';
import Link from 'next/link';
import { Upload } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { listRecentlyViewed, listMaterials, listOwnSubmissions } from '@/server/services/materials';
import { listRequests } from '@/server/services/requests';
import { getAdminStats } from '@/server/services/admin';
import { getRepresentativeEngagement } from '@/server/services/engagement';
import { listUpcomingAssignments } from '@/server/services/assignments';
import { listCourses } from '@/server/services/catalog';
import {
  getAdminAttendanceOverview,
  getCourseRepAttendanceSummary,
  getStudentAttendance,
} from '@/server/services/attendance';
import { Plus } from 'lucide-react';
import { EmptyState, PageHeader, StatTile, StatusBadge } from '@/components/ui';
import { DonutChart } from '@/components/donut-chart';
import { MaterialList } from '@/components/material-card';
import { formatDate, roleLabel, semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Dashboard' };

export default async function DashboardPage() {
  const actor = await requirePageActor();

  const [recent, bookmarks, requests, courses, notices] = await Promise.all([
    listRecentlyViewed(actor, 6),
    listMaterials(actor, { bookmarkedOnly: true, pageSize: 1 }),
    listRequests(actor, {}),
    listCourses(actor),
    listUpcomingAssignments(actor, 4),
  ]);

  const isAdmin = actor.role === 'admin';
  const isRep = actor.role === 'course_rep';

  const roleName = roleLabel(actor.role).toLowerCase();
  const roleArticle = /^[aeiou]/.test(roleName) ? 'an' : 'a';

  const submissions = isAdmin || isRep ? await listOwnSubmissions(actor) : [];
  const pending = submissions.filter((material) => material.status === 'pending').length;

  const stats = isAdmin ? await getAdminStats(actor) : null;
  const engagement = isRep ? await getRepresentativeEngagement(actor) : null;

  const attendanceAdmin = isAdmin ? await getAdminAttendanceOverview(actor) : null;
  const attendanceRep = isRep ? await getCourseRepAttendanceSummary(actor) : null;
  const attendanceStudent = !isAdmin && !isRep ? await getStudentAttendance(actor) : null;

  const latest = await listMaterials(actor, { pageSize: 6 });

  return (
    <div className="space-y-8">
      <PageHeader
        title={`Welcome back, ${actor.displayName ?? actor.indexNumber}`}
        description={`You are signed in as ${roleArticle} ${roleName}.`}
        actions={
          isAdmin || isRep ? (
            <Link href="/upload" className="cv-btn cv-btn-primary">
              <Upload size={16} />
              Upload material
            </Link>
          ) : (
            <Link href="/requests" className="cv-btn cv-btn-secondary">
              Request material
            </Link>
          )
        }
      />

      {stats ? (
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Students" value={stats.students} href="/admin/students" />
          <StatTile
            label="Pending registrations"
            value={stats.pendingRegistrations}
            href="/admin/registrations"
            hint="Awaiting approval"
          />
          <StatTile
            label="Pending uploads"
            value={stats.pendingMaterials}
            href="/admin/uploads"
            hint="Waiting for review"
          />
          <StatTile label="Approved material" value={stats.approvedMaterials} href="/admin/materials" />
          <StatTile label="Open requests" value={stats.openRequests} href="/admin/requests" />
        </section>
      ) : null}

      {/* Attendance Section */}
      {isRep && attendanceRep ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-navy">Attendance Management</h2>
              <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-hover">
                Course Rep
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Link href="/attendance/new" className="cv-btn cv-btn-secondary py-1 text-xs">
                <Plus size={13} />
                New session
              </Link>
              <Link href="/attendance" className="text-sm text-accent hover:underline">
                View all
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatTile
              label="Students in class"
              value={attendanceRep.totalStudents}
              href="/attendance"
            />
            <StatTile
              label="Sessions conducted"
              value={attendanceRep.totalSessions}
              href="/attendance"
            />
            <div className="cv-card p-3 sm:col-span-2">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Latest Session</p>
              {attendanceRep.latestSession ? (
                <div className="mt-1 flex items-baseline justify-between">
                  <div className="min-w-0 pr-2">
                    <p className="font-semibold text-navy text-xs truncate">
                      {attendanceRep.latestSession.courseName}
                    </p>
                    <p className="text-[11px] text-muted">
                      {attendanceRep.latestSession.sessionDate} at {attendanceRep.latestSession.startTime}
                      {attendanceRep.latestSession.topic ? ` · ${attendanceRep.latestSession.topic}` : ''}
                    </p>
                  </div>
                  <StatusBadge status={attendanceRep.latestSession.status} />
                </div>
              ) : (
                <p className="mt-1 text-xs text-faint">No sessions conducted yet.</p>
              )}
            </div>
          </div>

          {attendanceRep.recentSessions.length > 0 ? (
            <div className="cv-card overflow-x-auto">
              <table className="cv-table w-full">
                <thead>
                  <tr>
                    <th>Session Date</th>
                    <th>Course</th>
                    <th>Topic</th>
                    <th className="text-center">Status</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {attendanceRep.recentSessions.slice(0, 3).map((s) => (
                    <tr key={s.id}>
                      <td className="text-xs font-medium text-navy">{s.sessionDate}</td>
                      <td className="text-xs text-muted">{s.courseName}</td>
                      <td className="text-xs text-muted">{s.topic || '—'}</td>
                      <td className="text-center">
                        <StatusBadge status={s.status} />
                      </td>
                      <td className="text-right">
                        <Link href={`/attendance/${s.id}`} className="text-xs text-accent hover:underline">
                          Manage
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      {!isAdmin && !isRep && attendanceStudent ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-navy">Attendance Record</h2>
            <Link href="/attendance" className="text-sm text-accent hover:underline">
              View full history
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatTile
              label="Classes held"
              value={attendanceStudent.stats.totalFinalizedSessions}
              href="/attendance"
            />
            <StatTile
              label="Attended"
              value={attendanceStudent.stats.presentCount}
              href="/attendance"
            />
            <StatTile
              label="Missed"
              value={attendanceStudent.stats.absentCount}
              href="/attendance"
            />
            <StatTile
              label="Attendance rate"
              value={
                attendanceStudent.stats.totalFinalizedSessions > 0
                  ? `${attendanceStudent.stats.attendancePercentage}%`
                  : '—'
              }
              hint={
                attendanceStudent.stats.lateCount > 0
                  ? `${attendanceStudent.stats.lateCount} late`
                  : undefined
              }
              href="/attendance"
            />
          </div>

          {attendanceStudent.history.length > 0 ? (
            <div className="cv-card overflow-x-auto">
              <table className="cv-table w-full">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Course</th>
                    <th>Topic</th>
                    <th className="text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {attendanceStudent.history.slice(0, 3).map((h) => (
                    <tr key={h.id}>
                      <td className="text-xs font-medium text-navy">{h.sessionDate}</td>
                      <td className="text-xs text-muted">{h.courseName}</td>
                      <td className="text-xs text-muted">{h.topic || '—'}</td>
                      <td className="text-right">
                        <StatusBadge status={h.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      {isAdmin && attendanceAdmin ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-navy">Attendance Overview</h2>
            <Link href="/attendance" className="text-sm text-accent hover:underline">
              View across courses
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatTile
              label="Total sessions"
              value={attendanceAdmin.totalSessions}
              href="/attendance"
            />
            <StatTile
              label="Finalized"
              value={attendanceAdmin.finalizedSessions}
              href="/attendance"
            />
            <StatTile
              label="Draft sessions"
              value={attendanceAdmin.draftSessions}
              href="/attendance"
            />
            <StatTile
              label="Overall attendance"
              value={
                attendanceAdmin.finalizedSessions > 0
                  ? `${attendanceAdmin.overallAttendanceRate}%`
                  : '—'
              }
              href="/attendance"
            />
          </div>
        </section>
      ) : null}

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Assignment notices</h2>
          <Link href="/assignments" className="text-sm text-accent hover:underline">
            View all
          </Link>
        </div>
        {notices.length === 0 ? (
          <EmptyState
            title="No assignments yet"
            description="No assignments have been assigned to your courses yet."
          />
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {notices.map((assignment) => (
              <li key={assignment.id}>
                <Link
                  href={`/assignments/${assignment.id}`}
                  className="cv-card flex h-full flex-col gap-1 p-4 transition-colors hover:bg-surface"
                >
                  <span className="text-xs font-medium uppercase tracking-wide text-muted">
                    {assignment.courseName}
                  </span>
                  <span className="font-medium text-navy">{assignment.title}</span>
                  <span className="text-xs text-faint">
                    Due {formatDate(assignment.dueOn)}
                    {assignment.attachmentCount > 0
                      ? ` · ${assignment.attachmentCount} attachment${
                          assignment.attachmentCount === 1 ? '' : 's'
                        }`
                      : ''}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          {isAdmin || isRep ? (
            <section>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold">Your submissions</h2>
                <Link href="/submissions" className="text-sm text-accent hover:underline">
                  View all
                </Link>
              </div>
              {submissions.length === 0 ? (
                <EmptyState
                  title="You have not uploaded anything yet"
                  description="Upload slides for a course you represent and they will appear here."
                />
              ) : (
                <div className="cv-card overflow-x-auto">
                  <table className="cv-table">
                    <thead>
                      <tr>
                        <th>Title</th>
                        <th>Course</th>
                        <th>Uploaded</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {submissions.slice(0, 6).map((material) => (
                        <tr key={material.id}>
                          <td data-label="Title">
                            <Link
                              href={`/materials/${material.id}`}
                              className="font-medium text-navy hover:text-accent hover:underline"
                            >
                              {material.title}
                            </Link>
                          </td>
                          <td data-label="Course" className="text-muted">
                            {material.courseName}
                          </td>
                          <td data-label="Uploaded" className="whitespace-nowrap text-muted">
                            {formatDate(material.createdAt)}
                          </td>
                          <td data-label="Status" className="whitespace-nowrap">
                            <StatusBadge status={material.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {pending > 0 ? (
                <p className="mt-2 text-xs text-faint">
                  {pending} submission{pending === 1 ? '' : 's'} waiting for an administrator.
                </p>
              ) : null}
            </section>
          ) : null}

          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                {isAdmin || isRep ? 'Recently viewed' : 'Latest material'}
              </h2>
              <Link href="/materials" className="text-sm text-accent hover:underline">
                Browse all
              </Link>
            </div>
            {(isAdmin || isRep ? recent : latest.items).length === 0 ? (
              <EmptyState
                title="Nothing here yet"
                description={
                  isAdmin || isRep
                    ? 'Material you open will appear here.'
                    : 'Nothing has been shared yet. Check back soon.'
                }
              />
            ) : (
              <MaterialList materials={isAdmin || isRep ? recent : latest.items} />
            )}
          </section>
        </div>

        <aside className="min-w-0 space-y-4">
          {engagement ? (
            <section className="cv-card p-4">
              <h2 className="text-sm font-semibold">Students in your courses</h2>
              {engagement.courseCount === 0 ? (
                <p className="mt-1 text-xs text-faint">
                  You are not assigned to a course yet, so there is nothing to measure.
                </p>
              ) : (
                <>
                  <p className="mt-1 text-xs text-faint">
                    Registered students who have read, bookmarked or downloaded material in the{' '}
                    {engagement.courseCount} course
                    {engagement.courseCount === 1 ? '' : 's'} you represent.
                  </p>
                  <div className="mt-4">
                    <DonutChart
                      size={128}
                      thickness={14}
                      ariaLabel={`${engagement.engagedStudents} of ${engagement.totalStudents} registered students have engaged with your courses.`}
                      centerValue={engagement.engagedStudents}
                      centerLabel="engaged"
                      slices={[
                        {
                          label: 'Engaged',
                          value: engagement.engagedStudents,
                          color: 'var(--color-accent)',
                        },
                        {
                          label: 'Not yet engaged',
                          value: Math.max(
                            engagement.totalStudents - engagement.engagedStudents,
                            0,
                          ),
                          color: 'var(--color-line-strong)',
                        },
                      ]}
                    />
                  </div>
                </>
              )}
            </section>
          ) : null}

          <section className="cv-card p-4">
            <h2 className="text-sm font-semibold">At a glance</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-muted">Bookmarked</dt>
                <dd className="font-medium tabular-nums">{bookmarks.total}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-muted">Requests</dt>
                <dd className="font-medium tabular-nums">{requests.total}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-muted">Courses</dt>
                <dd className="font-medium tabular-nums">{courses.length}</dd>
              </div>
            </dl>
          </section>

          {requests.items.length > 0 ? (
            <section className="cv-card p-4">
              <h2 className="text-sm font-semibold">Recent requests</h2>
              <ul className="mt-3 space-y-2.5">
                {requests.items.slice(0, 5).map((request) => (
                  <li key={request.id} className="text-sm">
                    <p className="font-medium text-navy">{request.title}</p>
                    <p className="text-xs text-faint">
                      {request.courseName ?? 'General'} · {semesterLabel(request.semester)}
                    </p>
                  </li>
                ))}
              </ul>
              <Link href="/requests" className="mt-3 inline-block text-sm text-accent hover:underline">
                View all requests
              </Link>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
