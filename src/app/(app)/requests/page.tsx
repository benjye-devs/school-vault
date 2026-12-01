import type { Metadata } from 'next';
import Link from 'next/link';
import { ClipboardList } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { listRequests } from '@/server/services/requests';
import { listCourses } from '@/server/services/catalog';
import { EmptyState, PageHeader, StatusBadge } from '@/components/ui';
import { RequestForm } from '@/components/request-form';
import { RequestActions } from '@/components/request-actions';
import { formatDate, semesterLabel, titleCase } from '@/lib/format';

export const metadata: Metadata = { title: 'Material requests' };

export default async function RequestsPage() {
  const actor = await requirePageActor();
  const [requests, courses] = await Promise.all([listRequests(actor, {}), listCourses(actor)]);

  const isStudent = actor.role === 'student';

  return (
    <div className="space-y-8">
      <PageHeader
        title={isStudent ? 'Request material' : 'Material requests'}
        description={
          isStudent
            ? 'Ask a course representative for slides or notes that are missing.'
            : 'Requests raised by students for the courses you are responsible for.'
        }
      />

      <div className="grid gap-6 xl:grid-cols-[22rem_minmax(0,1fr)]">
        <RequestForm
          courses={courses.map((course) => ({
            id: course.id,
            courseName: course.courseName,
            courseCode: course.courseCode,
            academicYear: course.academicYear,
            semester: course.semester,
          }))}
        />

        <section className="space-y-3">
          <h2 className="text-sm font-semibold">
            {isStudent ? 'Your requests' : 'Open requests'} ({requests.total})
          </h2>

          {requests.items.length === 0 ? (
            <EmptyState
              icon={<ClipboardList size={28} />}
              title="No requests yet"
              description="When a student asks for material, it appears here."
            />
          ) : (
            <ul className="space-y-2">
              {requests.items.map((request) => (
                <li
                  key={request.id}
                  id={`request-${request.id}`}
                  className="cv-card scroll-mt-20 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-navy">{request.title}</p>
                      <p className="mt-0.5 text-xs text-muted">
                        {titleCase(request.kind)}
                        {request.courseName ? ` · ${request.courseName}` : ''}
                        {request.academicYear ? ` · ${request.academicYear}` : ''}
                        {request.semester ? ` · ${semesterLabel(request.semester)}` : ''}
                      </p>
                    </div>
                    <StatusBadge status={request.status} />
                  </div>

                  {request.notes ? (
                    <p className="mt-2 text-sm text-muted">{request.notes}</p>
                  ) : null}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                    <p className="text-xs text-faint">
                      {request.requesterName ?? 'Unknown'} · {formatDate(request.createdAt)}
                      {request.materialId ? (
                        <>
                          {' · '}
                          <Link
                            href={`/materials/${request.materialId}`}
                            className="text-accent hover:underline"
                          >
                            linked material
                          </Link>
                        </>
                      ) : null}
                    </p>

                    {!isStudent && request.status !== 'fulfilled' && request.status !== 'rejected' ? (
                      <RequestActions requestId={request.id} canReject={actor.role === 'admin'} />
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
