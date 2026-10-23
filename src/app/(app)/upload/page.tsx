import type { Metadata } from 'next';
import Link from 'next/link';
import { Info } from 'lucide-react';
import { requirePageUploader } from '@/server/auth/guards';
import { listUploadableCourses } from '@/server/services/catalog';
import { listTopicsForCourses } from '@/server/services/materials';
import { env } from '@/lib/env';
import { EmptyState, Notice, PageHeader } from '@/components/ui';
import { UploadForm } from '@/components/upload-form';

export const metadata: Metadata = { title: 'Upload material' };

export default async function UploadPage() {
  const actor = await requirePageUploader();
  const courses = await listUploadableCourses(actor);
  const topicsByCourse = await listTopicsForCourses(
    actor,
    courses.map((course) => course.id),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Upload material"
        description="Share lecture slides, notes or documents with the students of a course you represent."
      />

      {courses.length === 0 ? (
        <EmptyState
          icon={<Info size={28} />}
          title="You are not a representative for any course yet"
          description="An administrator appoints course representatives and assigns them the courses they may upload for. Until then you cannot upload anything."
          action={
            <Link href="/requests" className="cv-btn cv-btn-secondary">
              View material requests
            </Link>
          }
        />
      ) : (
        <>
          <Notice tone="info">
            You can only upload for the courses listed below. Every upload is checked against your
            current assignment on the server, and is reviewed by an administrator before students
            see it.
          </Notice>
          <UploadForm
            courses={courses.map((course) => ({
              id: course.id,
              courseName: course.courseName,
              courseCode: course.courseCode,
              academicYear: course.academicYear,
              semester: course.semester,
              topics: topicsByCourse[course.id] ?? [],
            }))}
            maxUploadMb={Math.floor(env.maxUploadBytes / (1024 * 1024))}
          />
        </>
      )}
    </div>
  );
}
