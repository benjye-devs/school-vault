import Link from 'next/link';
import { BookOpen } from 'lucide-react';
import { EmptyState } from '@/components/ui';

export default function CourseNotFound() {
  return (
    <EmptyState
      icon={<BookOpen size={28} />}
      title="Course not available"
      description="This course is not on your list. It may be archived, or your account may not be enrolled or assigned to it."
      action={
        <Link href="/courses" className="cv-btn cv-btn-secondary">
          Back to My Courses
        </Link>
      }
    />
  );
}
