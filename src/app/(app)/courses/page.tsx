import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { listMyCourses } from '@/server/services/catalog';
import { PageHeader } from '@/components/ui';
import { CourseBrowser } from '@/components/course-browser';
import { CreateCourseForm } from '@/components/admin/courses-actions';

export const metadata: Metadata = { title: 'My Courses' };

export default async function CoursesPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; semester?: string; q?: string }>;
}) {
  const actor = await requirePageActor();
  const params = await searchParams;
  const courses = await listMyCourses(actor);

  // Derive filters from this caller's courses only, so the page never leaks
  // terms from courses the account cannot open.
  const academicYears = [...new Set(courses.map((course) => course.academicYear))].sort((a, b) =>
    b.localeCompare(a),
  );
  const semesters = [...new Set(courses.map((course) => course.semester))].sort((a, b) => a - b);

  return (
    <div className="space-y-8">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm text-muted">
        <Link href="/dashboard" className="transition hover:text-accent">
          Home
        </Link>
        <ChevronRight size={14} className="text-faint" aria-hidden />
        <span className="font-medium text-navy">My Courses</span>
      </nav>

      <PageHeader
        title="My Courses"
        description="Your courses, materials and class resources in one place. Search by title or code, then narrow by academic year and semester."
        actions={actor.role === 'admin' ? <CreateCourseForm /> : undefined}
      />

      <CourseBrowser
        courses={courses}
        academicYears={academicYears}
        semesters={semesters}
        initialYear={params.year ?? ''}
        initialSemester={params.semester ?? ''}
        initialQuery={params.q ?? ''}
        role={actor.role}
      />
    </div>
  );
}
