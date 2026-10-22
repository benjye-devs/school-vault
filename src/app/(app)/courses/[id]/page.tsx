import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { getCourse } from '@/server/services/catalog';
import { listMaterials } from '@/server/services/materials';
import { DetailRow, EmptyState, PageHeader } from '@/components/ui';
import { MaterialList } from '@/components/material-card';
import { semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Course' };

export default async function CoursePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;

  let course;
  try {
    course = await getCourse(actor, id);
  } catch {
    notFound();
  }

  const materials = await listMaterials(actor, { courseId: course.id, pageSize: 24 });

  return (
    <div className="space-y-6">
      <nav className="flex items-center gap-1 text-sm text-muted">
        <Link href="/courses" className="hover:text-accent">
          Courses
        </Link>
        <ChevronRight size={14} className="text-faint" />
        <span className="text-ink">{course.courseName}</span>
      </nav>

      <PageHeader
        title={course.courseName}
        description={
          <>
            {course.courseCode ? <span className="font-mono">{course.courseCode} · </span> : null}
            {semesterLabel(course.semester)} · {course.academicYear}
            {course.lecturerName ? ` · ${course.lecturerName}` : ''}
          </>
        }
      />

      {course.description ? (
        <p className="max-w-3xl text-sm leading-relaxed text-muted">{course.description}</p>
      ) : null}

      <section>
        <h2 className="mb-3 text-sm font-semibold text-navy">
          Material ({materials.total})
        </h2>
        {materials.items.length === 0 ? (
          <EmptyState
            title="No material for this course yet"
            description="Nothing has been shared for this course. Students can ask for material from the requests page."
          />
        ) : (
          <MaterialList materials={materials.items} />
        )}
      </section>

      <section className="cv-card p-5">
        <h2 className="text-sm font-semibold">Course details</h2>
        <dl className="mt-2">
          <DetailRow label="Code">{course.courseCode ?? '—'}</DetailRow>
          <DetailRow label="Semester">{semesterLabel(course.semester)}</DetailRow>
          <DetailRow label="Academic year">{course.academicYear}</DetailRow>
          <DetailRow label="Lecturer">{course.lecturerName ?? '—'}</DetailRow>
          <DetailRow label="Status">{course.status === 'active' ? 'Active' : 'Archived'}</DetailRow>
        </dl>
      </section>
    </div>
  );
}
