import type { ReactNode } from 'react';
import {
  BookOpen,
  ClipboardList,
  FileQuestion,
  FolderOpen,
  NotebookPen,
  Presentation,
} from 'lucide-react';
import type { CourseMaterialCategory } from '@/lib/course-library';
import { groupMaterialsForCourse } from '@/lib/course-library';
import type { Material } from '@/lib/types';
import { CourseMaterialCard } from '@/components/course-material-card';
import { EmptyState } from '@/components/ui';

const CATEGORY_ICONS: Record<CourseMaterialCategory, ReactNode> = {
  slides: <Presentation size={16} aria-hidden />,
  notes: <NotebookPen size={16} aria-hidden />,
  assignments: <ClipboardList size={16} aria-hidden />,
  'past-questions': <FileQuestion size={16} aria-hidden />,
  other: <FolderOpen size={16} aria-hidden />,
};

/**
 * Course resources grouped by the folder names the course actually uses.
 * Unrecognised folders and unfiled material stay together in Other resources.
 */
export function CourseLibrary({
  materials,
  editHrefs = {},
}: {
  materials: Material[];
  editHrefs?: Record<string, string>;
}) {
  const sections = groupMaterialsForCourse(materials);

  if (sections.length === 0) {
    return (
      <EmptyState
        icon={<BookOpen size={28} />}
        title="No learning materials yet"
        description="Materials shared for this course will appear here once they are available to your account."
      />
    );
  }

  return (
    <div className="space-y-7">
      {sections.map((section) => (
        <section key={section.key} aria-labelledby={`resources-${section.key}`}>
          <div className="mb-3 flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-accent-soft text-accent">
              {CATEGORY_ICONS[section.key]}
            </span>
            <h3 id={`resources-${section.key}`} className="text-sm font-semibold text-navy">
              {section.label}
            </h3>
            <span className="text-xs font-normal text-faint">({section.materials.length})</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {section.materials.map((material) => (
              <CourseMaterialCard
                key={material.id}
                material={material}
                editHref={editHrefs[material.id]}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
