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
});