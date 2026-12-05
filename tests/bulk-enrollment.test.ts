import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  enrollTestStudent,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import { POST as bulkRoute } from '@/app/api/admin/attendance/enrollments/bulk/route';

const PASSWORD = 'password123';

describe('bulk enrollment', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });
  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  it('enrolls all approved students into selected courses', async () => {
    const admin = await createAccount({ indexNumber: 'ADMIN/BULK', password: PASSWORD, role: 'admin' });
    const student = await registerTestStudent({ indexNumber: 'STU/BULK/1', password: PASSWORD, displayName: 'Bulk Student' });
    const courseId = await createCourse({ courseName: 'Bulk Course', courseCode: 'BULK101' });
    signOut();
    await signIn('ADMIN/BULK', PASSWORD);

    const response = await bulkRoute(
      new Request('http://localhost/api/admin/attendance/enrollments/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseIds: [courseId], enrolledOn: '2026-01-01' }),
      }),
    );
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.enrolled).toBe(1);
    expect(data.failed).toBe(0);
    void admin;
    void student;
  });

  it('rejects unauthenticated or invalid requests', async () => {
    signOut();
    const response = await bulkRoute(
      new Request('http://localhost/api/admin/attendance/enrollments/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseIds: ['not-a-uuid'], enrolledOn: '2026-01-01' }),
      }),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it('prevents duplicate enrollments, reports accurate skipped counts, and handles missing courses', async () => {
    await createAccount({ indexNumber: 'ADMIN/BULK2', password: PASSWORD, role: 'admin' });
    await registerTestStudent({ indexNumber: 'STU/BULK/2', password: PASSWORD, displayName: 'Bulk Student 2' });
    const courseId = await createCourse({ courseName: 'Bulk Course 2', courseCode: 'BULK102' });
    const missingCourseId = '00000000-0000-4000-8000-000000000999';
    signOut();
    await signIn('ADMIN/BULK2', PASSWORD);

    const first = await bulkRoute(
      new Request('http://localhost/api/admin/attendance/enrollments/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseIds: [courseId, missingCourseId], enrolledOn: '2026-01-01' }),
      }),
    );
    expect(first.status).toBe(200);
    const firstData = await first.json();
    expect(firstData.enrolled).toBe(1);
    expect(firstData.skipped).toBe(0);
    expect(firstData.failed).toBe(1);
    expect(firstData.errors).toHaveLength(1);

    const second = await bulkRoute(
      new Request('http://localhost/api/admin/attendance/enrollments/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseIds: [courseId], enrolledOn: '2026-01-01' }),
      }),
    );
    expect(second.status).toBe(200);
    const secondData = await second.json();
    expect(secondData.enrolled).toBe(0);
    expect(secondData.skipped).toBe(1);
    expect(secondData.failed).toBe(0);
  });

  it('forbids students from performing bulk enrollment', async () => {
    await registerTestStudent({ indexNumber: 'STU/BULK/3', password: PASSWORD, displayName: 'Student' });
    const courseId = await createCourse({ courseName: 'Bulk Course 3', courseCode: 'BULK103' });
    signOut();
    await signIn('STU/BULK/3', PASSWORD);

    const response = await bulkRoute(
      new Request('http://localhost/api/admin/attendance/enrollments/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseIds: [courseId], enrolledOn: '2026-01-01' }),
      }),
    );
    expect(response.status).toBe(403);
  });
});