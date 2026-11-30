/**
 * Presentation helpers for a course library.
 *
 * Materials do not have a category column. The only course-owned structure is
 * the free-text `topic` folder path, so categories are derived from the first
 * folder name when it uses one of the recognised labels. Anything else stays
 * in "Other resources" rather than being guessed from a filename or MIME type.
 */
import type { Material } from '@/lib/types';

export type CourseMaterialCategory =
  | 'slides'
  | 'notes'
  | 'assignments'
  | 'past-questions'
  | 'other';

export interface CourseMaterialSection {
  key: CourseMaterialCategory;
  label: string;
  materials: Material[];
}

const CATEGORY_LABELS: Record<CourseMaterialCategory, string> = {
  slides: 'Lecture slides',
  notes: 'Lecture notes',
  assignments: 'Assignments',
  'past-questions': 'Past questions',
  other: 'Other resources',
};

const CATEGORY_ORDER: CourseMaterialCategory[] = [
  'slides',
  'notes',
  'assignments',
  'past-questions',
  'other',
];

const TOPIC_ALIASES: Record<Exclude<CourseMaterialCategory, 'other'>, string[]> = {
  slides: ['slides', 'slide', 'lecture slides', 'presentations', 'presentation'],
  notes: ['notes', 'note', 'lecture notes', 'readings', 'reading'],
  assignments: ['assignments', 'assignment', 'coursework', 'homework'],
  'past-questions': ['past questions', 'past question', 'past papers', 'past paper'],
};

function normaliseTopic(topic: string | null | undefined): string {
  const firstSegment = (topic ?? '').split('/')[0] ?? '';
  return firstSegment
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Map a stored topic folder to a known resource category, if it names one. */
export function categoryForTopic(
  topic: string | null | undefined,
): Exclude<CourseMaterialCategory, 'other'> | null {
  const label = normaliseTopic(topic);
  if (!label) return null;
  for (const key of CATEGORY_ORDER) {
    if (key === 'other') continue;
    if (TOPIC_ALIASES[key].includes(label)) return key;
  }
  return null;
}

/** Group visible course material into the five library sections. */
export function groupMaterialsForCourse(materials: Material[]): CourseMaterialSection[] {
  const grouped = new Map<CourseMaterialCategory, Material[]>();
  for (const key of CATEGORY_ORDER) grouped.set(key, []);

  for (const material of materials) {
    const key = categoryForTopic(material.topic) ?? 'other';
    grouped.get(key)?.push(material);
  }

  return CATEGORY_ORDER.filter((key) => (grouped.get(key)?.length ?? 0) > 0).map((key) => ({
    key,
    label: CATEGORY_LABELS[key],
    materials: grouped.get(key) ?? [],
  }));
}

/** Public labels for the categories, exported for headings and tests. */
export const COURSE_MATERIAL_CATEGORY_LABELS = CATEGORY_LABELS;
