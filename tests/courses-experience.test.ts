import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getMyCourse, listMyCourses } from '@/server/services/catalog';
import {
  authoriseFileAccess,
  listCourseLibrary,
  toggleBookmark,
} from '@/server/services/materials';
import { groupMaterialsForCourse } from '@/lib/course-library';
import { withOwner } from '@/server/db/client';
import {
  appointRepresentative,
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  enrollTestStudent,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';

const PASSWORD = 'password123';

describe('My Courses experience', () => {
  let enrolledCourse: string;
  let representedCourse: string;
  let archivedCourse: string;
  let futureCourse: string;
  let visibleMaterial: string;

  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();

    await createAccount({
      indexNumber: 'ADMIN/COURSES',
      password: PASSWORD,
      role: 'admin',
      displayName: 'Courses Admin',
    });
    const representative = await registerTestStudent({
      indexNumber: 'REP/COURSES',
      password: PASSWORD,
      displayName: 'Course Rep One',
    });
    const student = await registerTestStudent({
      indexNumber: 'STUDENT/COURSES',
      password: PASSWORD,
      displayName: 'Course Student',
    });
    await registerTestStudent({
      indexNumber: 'STUDENT/NEW',
      password: PASSWORD,
      displayName: 'Newly Registered Student',
    });

    enrolledCourse = await createCourse({
      courseName: 'Enrolled Course',
      courseCode: 'CSC101',
      academicYear: '2026/2027',
      semester: 1,
    });
    representedCourse = await createCourse({
      courseName: 'Represented Course',
      courseCode: 'CSC202',
      academicYear: '2026/2027',
      semester: 2,
    });
    archivedCourse = await createCourse({
      courseName: 'Archived Course',
      courseCode: 'CSC303',
      academicYear: '2025/2026',
      semester: 1,
    });
    futureCourse = await createCourse({
      courseName: 'Future Course',
      courseCode: 'CSC404',
      academicYear: '2027/2028',
      semester: 1,
    });

    await withOwner(async (tx) => {
      await tx.query(`UPDATE public.courses SET status = 'archived' WHERE id = $1`, [archivedCourse]);
    });

    await appointRepresentative(representative.id, [representedCourse]);
    await enrollTestStudent(student.id, enrolledCourse);
    await enrollTestStudent(student.id, futureCourse, '2099-01-01');

    await withOwner(async (tx) => {
      const result = await tx.query<{ id: string; title: string }>(
        `INSERT INTO public.materials
           (title, topic, course_id, academic_year, semester, storage_path,
            original_filename, file_type, file_size, uploaded_by, status)
         VALUES
           ('Visible slides', 'Lecture Slides/week-1', $1, '2026/2027', 1,
            'courses/visible.pdf', 'visible.pdf', 'application/pdf', 100, $2, 'approved'),
           ('Pending material', NULL, $1, '2026/2027', 1,
            'courses/pending.pdf', 'pending.pdf', 'application/pdf', 100, $2, 'pending'),
           ('Represented resource', 'Assignments', $3, '2026/2027', 2,
            'courses/represented.pdf', 'represented.pdf', 'application/pdf', 100, $2, 'approved')
         RETURNING id, title`,
        [enrolledCourse, representative.id, representedCourse],
      );
      const visible = result.rows.find((row) => row.title === 'Visible slides');
      if (!visible) throw new Error('Fixture material was not created');
      visibleMaterial = visible.id;
    });
  });

  it('shows students only their active enrolments and no assignment names', async () => {
    const actor = await signIn('STUDENT/COURSES', PASSWORD);
    const courses = await listMyCourses(actor);
    const ids = courses.map((course) => course.id);

    expect(ids).toContain(enrolledCourse);
    expect(ids).not.toContain(representedCourse);
    expect(ids).not.toContain(archivedCourse);
    expect(ids).not.toContain(futureCourse);
    expect(courses[0].representativeNames).toEqual([]);
    await expect(getMyCourse(actor, representedCourse)).rejects.toThrow();

    const library = await listCourseLibrary(actor, enrolledCourse);
    expect(library.map((item) => item.title)).toEqual(['Visible slides']);
    expect(groupMaterialsForCourse(library)[0].key).toBe('slides');

    await toggleBookmark(actor, visibleMaterial, true);
    const bookmarked = await listCourseLibrary(actor, enrolledCourse);
    expect(bookmarked[0].bookmarked).toBe(true);

    const preview = await authoriseFileAccess(actor, visibleMaterial, 'inline');
    const download = await authoriseFileAccess(actor, visibleMaterial, 'attachment');
    expect(preview.material.id).toBe(visibleMaterial);
    expect(download.disposition).toBe('attachment');
  });

  it('hides every course from a newly registered student with no enrollment record', async () => {
    const existing = await signIn('STUDENT/COURSES', PASSWORD);
    expect((await listMyCourses(existing)).map((course) => course.id)).toContain(enrolledCourse);

    signOut();
    const newlyRegistered = await signIn('STUDENT/NEW', PASSWORD);
    expect(await listMyCourses(newlyRegistered)).toEqual([]);
    await expect(getMyCourse(newlyRegistered, enrolledCourse)).rejects.toThrow();
  });

  it('shows representatives only their assigned courses and permitted personnel', async () => {
    const actor = await signIn('REP/COURSES', PASSWORD);
    const courses = await listMyCourses(actor);
    const ids = courses.map((course) => course.id);

    expect(ids).toEqual([representedCourse]);
    expect(courses[0].representativeNames).toContain('Course Rep One');
    await expect(getMyCourse(actor, enrolledCourse)).rejects.toThrow();
  });

  it('keeps the full catalogue and all visible material states for administrators', async () => {
    const actor = await signIn('ADMIN/COURSES', PASSWORD);
    const courses = await listMyCourses(actor);
    const ids = courses.map((course) => course.id);

    expect(ids).toContain(enrolledCourse);
    expect(ids).toContain(representedCourse);
    expect(ids).toContain(archivedCourse);
    expect(courses.find((course) => course.id === representedCourse)?.representativeNames).toContain(
      'Course Rep One',
    );

    const library = await listCourseLibrary(actor, enrolledCourse);
    expect(library.map((item) => item.title).sort()).toEqual(['Pending material', 'Visible slides']);
  });
});
