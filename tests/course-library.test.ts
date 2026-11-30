import { describe, expect, it } from 'vitest';
import {
  categoryForTopic,
  groupMaterialsForCourse,
} from '@/lib/course-library';
import type { Material } from '@/lib/types';

function material(id: string, topic: string | null): Material {
  return {
    id,
    title: `Material ${id}`,
    topic,
    description: null,
    lecturerName: null,
    courseId: 'course-1',
    courseName: 'Course',
    courseCode: 'CSC101',
    academicYear: '2026/2027',
    semester: 1,
    storagePath: `materials/${id}.pdf`,
    originalFilename: `${id}.pdf`,
    fileType: 'application/pdf',
    fileSize: 100,
    uploadedBy: 'uploader-1',
    uploaderName: 'Uploader',
    uploaderRole: 'course_rep',
    status: 'approved',
    moderationFeedback: null,
    approvedBy: null,
    approvedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('course library categories', () => {
  it('maps recognised topic folders to the five resource categories', () => {
    expect(categoryForTopic('Lecture Slides/week-1')).toBe('slides');
    expect(categoryForTopic('lecture_notes')).toBe('notes');
    expect(categoryForTopic('Assignments')).toBe('assignments');
    expect(categoryForTopic('Past Questions/2024')).toBe('past-questions');
    expect(categoryForTopic('Week 1')).toBeNull();
    expect(categoryForTopic(null)).toBeNull();
  });

  it('groups only populated sections and keeps unknown folders in Other resources', () => {
    const sections = groupMaterialsForCourse([
      material('a', 'Assignments'),
      material('b', 'Lecture slides'),
      material('c', 'Week 3'),
      material('d', null),
    ]);

    expect(sections.map((section) => section.key)).toEqual([
      'slides',
      'assignments',
      'other',
    ]);
    expect(sections[0].materials.map((item) => item.id)).toEqual(['b']);
    expect(sections[2].materials.map((item) => item.id)).toEqual(['c', 'd']);
  });
});
