import type { Metadata } from 'next';
import Link from 'next/link';
import { Upload } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { listRecentlyViewed, listMaterials, listOwnSubmissions } from '@/server/services/materials';
import { listRequests } from '@/server/services/requests';
import { getAdminStats } from '@/server/services/admin';
import { getRepresentativeEngagement } from '@/server/services/engagement';
import { listCourses } from '@/server/services/catalog';
import { EmptyState, PageHeader, StatTile, StatusBadge } from '@/components/ui';
import { DonutChart } from '@/components/donut-chart';
import { MaterialList } from '@/components/material-card';
import { formatDate, roleLabel, semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Dashboard' };

export default async function DashboardPage() {
  const actor = await requirePageActor();

  const [recent, bookmarks, requests, courses] = await Promise.all([
    listRecentlyViewed(actor, 6),
    listMaterials(actor, { bookmarkedOnly: true, pageSize: 1 }),
    listRequests(actor, {}),
    listCourses(actor),
  ]);

  const isAdmin = actor.role === 'admin';
  const isRep = actor.role === 'course_rep';

  const roleName = roleLabel(actor.role).toLowerCase();
  const roleArticle = /^[aeiou]/.test(roleName) ? 'an' : 'a';

  const submissions = isAdmin || isRep ? await listOwnSubmissions(actor) : [];
  const pending = submissions.filter((material) => material.status === 'pending').length;

  const stats = isAdmin ? await getAdminStats(actor) : null;
  const engagement = isRep ? await getRepresentativeEngagement(actor) : null;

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
            label="Pending uploads"
            value={stats.pendingMaterials}
            href="/admin/uploads"
            hint="Waiting for review"
          />
          <StatTile label="Approved material" value={stats.approvedMaterials} href="/admin/materials" />
          <StatTile label="Open requests" value={stats.openRequests} href="/admin/requests" />
        </section>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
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

        <aside className="space-y-4">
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
