import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { getCourse, listUploadableCourses } from '@/server/services/catalog';
import { getMaterial, listTopicsForCourses } from '@/server/services/materials';
import { PageHeader, StatusBadge } from '@/components/ui';
import { MaterialEditForm } from '@/components/material-edit-form';

export const metadata: Metadata = { title: 'Edit material' };

export default async function EditMaterialPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requirePageActor();
  const { id } = await params;

  let material;
  try {
    material = await getMaterial(actor, id);
  } catch {
    notFound();
  }

  const canManage =
    actor.role === 'admin' || (actor.role === 'course_rep' && material.uploadedBy === actor.id);
  if (!canManage) redirect(`/materials/${material.id}`);

  let courses = await listUploadableCourses(actor);
  if (!courses.some((course) => course.id === material.courseId)) {
    // An archived course is not uploadable, but an administrator editing an
    // older file still needs to see where it currently lives.
    courses = [await getCourse(actor, material.courseId), ...courses];
  }

  const topicsByCourse = await listTopicsForCourses(
    actor,
    courses.map((course) => course.id),
  );

  return (
    <div className="space-y-8">
      <nav className="flex flex-wrap items-center gap-1 text-sm text-muted">
        <Link href="/materials" className="hover:text-accent">
          Materials
        </Link>
        <ChevronRight size={14} className="text-faint" />
        <Link href={`/materials/${material.id}`} className="hover:text-accent">
          {material.title}
        </Link>
        <ChevronRight size={14} className="text-faint" />
        <span className="text-ink">Edit</span>
      </nav>

      <PageHeader
        eyebrow="Material management"
        title="Edit material"
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={material.status} />
            <span>
              Update details, organize folders, and keep this resource easy to find. {actor.role === 'admin'
                ? 'You can also move it to another course.'
                : 'Course changes are restricted to administrators.'}
            </span>
          </span>
        }
      />

      <MaterialEditForm
        material={{
          id: material.id,
          title: material.title,
          topic: material.topic,
          description: material.description,
          lecturerName: material.lecturerName,
          courseId: material.courseId,
          academicYear: material.academicYear,
          semester: material.semester,
        }}
        courses={courses.map((course) => ({
          id: course.id,
          courseName: course.courseName,
          courseCode: course.courseCode,
          academicYear: course.academicYear,
          semester: course.semester,
          topics: topicsByCourse[course.id] ?? [],
        }))}
        canMoveCourse={actor.role === 'admin'}
      />
    </div>
  );
}
