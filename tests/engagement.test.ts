/**
 * Course representative engagement metrics.
 *
 * The counts must only ever describe the caller's own courses, and must not
 * leak individual student activity.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  appointRepresentative,
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import { withOwner } from '@/server/db/client';
import { getRepresentativeEngagement } from '@/server/services/engagement';
import type { Actor } from '@/lib/types';

const PASSWORD = 'password123';

async function insertMaterial(options: {
  courseId: string;
  uploadedBy: string;
  title: string;
}): Promise<string> {
  return withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.materials
         (title, course_id, academic_year, semester, storage_path,
          original_filename, file_type, file_size, uploaded_by, status)
       VALUES ($1, $2, '2024/2025', 1, $3, 'week-1.pdf', 'application/pdf', 1024, $4, 'approved')
       RETURNING id`,
      [
        options.title,
        options.courseId,
        `materials/${options.uploadedBy}/${options.title.replace(/\s+/g, '-')}.pdf`,
        options.uploadedBy,
      ],
    );
    return result.rows[0].id;
  });
}

describe('course representative engagement', () => {
  let student: Actor;
  let courseA: string;
  let courseB: string;
  let materialA: string;
  let materialB: string;

  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();

    const admin = await createAccount({
      indexNumber: 'ADMIN/100',
      password: PASSWORD,
      displayName: 'Stats Admin',
      role: 'admin',
    });
    const repAAccount = await registerTestStudent({
      indexNumber: 'CSC/2021/100',
      password: PASSWORD,
      displayName: 'Rep A',
    });
    const repBAccount = await registerTestStudent({
      indexNumber: 'CSC/2021/101',
      password: PASSWORD,
      displayName: 'Rep B',
    });
    const s1 = await registerTestStudent({
      indexNumber: 'CSC/2021/102',
      password: PASSWORD,
      displayName: 'Student One',
    });
    const s2 = await registerTestStudent({
      indexNumber: 'CSC/2021/103',
      password: PASSWORD,
      displayName: 'Student Two',
    });
    const s3 = await registerTestStudent({
      indexNumber: 'CSC/2021/104',
      password: PASSWORD,
      displayName: 'Student Three',
    });
    const suspended = await registerTestStudent({
      indexNumber: 'CSC/2021/105',
      password: PASSWORD,
      displayName: 'Suspended Student',
    });
    courseA = await createCourse({ courseName: 'Database Systems', courseCode: 'CSC401' });
    courseB = await createCourse({ courseName: 'Linear Algebra', courseCode: 'MAT202', semester: 2 });
    await appointRepresentative(repAAccount.id, [courseA], admin.id);
    await appointRepresentative(repBAccount.id, [courseB], admin.id);

    materialA = await insertMaterial({
      courseId: courseA,
      uploadedBy: admin.id,
      title: 'Week one',
    });
    materialB = await insertMaterial({
      courseId: courseB,
      uploadedBy: admin.id,
      title: 'Week two',
    });

    await withOwner(async (tx) => {
      // Two students engage with rep A's course, one with rep B's.
      await tx.query(
        `INSERT INTO public.material_views (profile_id, material_id) VALUES ($1, $2)`,
        [s1.id, materialA],
      );
      await tx.query(`INSERT INTO public.bookmarks (student_id, material_id) VALUES ($1, $2)`, [
        s2.id,
        materialA,
      ]);
      await tx.query(
        `INSERT INTO public.download_events (student_id, material_id) VALUES ($1, $2)`,
        [s3.id, materialB],
      );

      // A suspended account reads material too, but is not an active student.
      await tx.query(`UPDATE public.profiles SET account_status = 'suspended' WHERE id = $1`, [
        suspended.id,
      ]);
      await tx.query(
        `INSERT INTO public.material_views (profile_id, material_id) VALUES ($1, $2)`,
        [suspended.id, materialA],
      );
    });

    signOut();
    student = await signIn('CSC/2021/102', PASSWORD);
  });

  it('counts only active students engaged with the caller’s courses', async () => {
    signOut();
    const repA = await signIn('CSC/2021/100', PASSWORD);
    expect(await getRepresentativeEngagement(repA)).toEqual({
      totalStudents: 3,
      engagedStudents: 2,
      courseCount: 1,
    });

    signOut();
    const repB = await signIn('CSC/2021/101', PASSWORD);
    expect(await getRepresentativeEngagement(repB)).toEqual({
      totalStudents: 3,
      engagedStudents: 1,
      courseCount: 1,
    });
  });

  it('does not expose anything to a student', async () => {
    signOut();
    await signIn('CSC/2021/102', PASSWORD);
    await expect(getRepresentativeEngagement(student)).rejects.toThrow();
  });

  it('returns zeroes when the representative has no active courses', async () => {
    await createAccount({
      indexNumber: 'CSC/2021/199',
      password: PASSWORD,
      displayName: 'Lonely Rep',
      role: 'course_rep',
    });
    signOut();
    const lonely = await signIn('CSC/2021/199', PASSWORD);
    expect(await getRepresentativeEngagement(lonely)).toEqual({
      totalStudents: 3,
      engagedStudents: 0,
      courseCount: 0,
    });
  });
});
