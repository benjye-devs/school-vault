import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  clearDatabase,
  createAccount,
  createTestDatabase,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import type { Actor } from '@/lib/types';
import { parseTimetableText } from '@/server/services/student-timetables';
import { POST as addRoute } from '@/app/api/my-timetable/entries/route';
import { PATCH as patchRoute, DELETE as deleteRoute } from '@/app/api/my-timetable/entries/[id]/route';
import { GET as timetableRoute } from '@/app/api/my-timetable/route';

const PASSWORD = 'password123';

function params(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

describe('personal timetables', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  it('parses a plain-text weekly timetable', () => {
    const text = `
      Monday
      08:00 - 10:00 CSC101 Introduction to Computing Room A1 Dr. Mensah
      Tuesday
      13:00 - 14:30 MTH202 Linear Algebra LT2
    `;
    const result = parseTimetableText(text);
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({
      dayOfWeek: 0,
      startTime: '08:00',
      endTime: '10:00',
      courseCode: 'CSC101',
      venue: 'Room A1',
      lecturer: 'Dr. Mensah',
    });
    expect(result.entries[0].courseTitle).toContain('Introduction to Computing');
    expect(result.entries[1].dayOfWeek).toBe(1);
  });

  it('supports manual entry management for the signed-in student', async () => {
    await registerTestStudent({ indexNumber: 'STU/TT/1', password: PASSWORD, displayName: 'Timetable Student' });
    const student = await signIn('STU/TT/1', PASSWORD);

    const createdResponse = await addRoute(
      new Request('http://localhost/api/my-timetable/entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dayOfWeek: 2,
          startTime: '09:00',
          endTime: '10:30',
          courseTitle: 'Data Structures',
          courseCode: 'CSC201',
          venue: 'Lab 3',
          lecturer: 'Dr. Ada',
        }),
      }),
    );
    expect(createdResponse.status).toBe(201);
    const created = await createdResponse.json();
    expect(created.entry.courseTitle).toBe('Data Structures');

    const listResponse = await timetableRoute();
    expect(listResponse.status).toBe(200);
    const listed = await listResponse.json();
    expect(listed.entries).toHaveLength(1);

    const updatedResponse = await patchRoute(
      new Request(`http://localhost/api/my-timetable/entries/${created.entry.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ venue: 'Lab 4', endTime: '11:00' }),
      }),
      params(created.entry.id),
    );
    expect(updatedResponse.status).toBe(200);
    const updated = await updatedResponse.json();
    expect(updated.entry.venue).toBe('Lab 4');
    expect(updated.entry.endTime).toBe('11:00');

    const deleteResponse = await deleteRoute(
      new Request(`http://localhost/api/my-timetable/entries/${created.entry.id}`, { method: 'DELETE' }),
      params(created.entry.id),
    );
    expect(deleteResponse.status).toBe(200);

    const afterDelete = await timetableRoute();
    const finalList = await afterDelete.json();
    expect(finalList.entries).toHaveLength(0);
    void student;
  });

  it('rejects invalid manual entries', async () => {
    await registerTestStudent({ indexNumber: 'STU/TT/2', password: PASSWORD, displayName: 'Timetable Student 2' });
    await signIn('STU/TT/2', PASSWORD);

    const response = await addRoute(
      new Request('http://localhost/api/my-timetable/entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dayOfWeek: 9,
          startTime: '09:00',
          endTime: '08:00',
          courseTitle: '   ',
        }),
      }),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it('does not expose another user\u2019s entries', async () => {
    const first = await registerTestStudent({ indexNumber: 'STU/TT/3', password: PASSWORD, displayName: 'Student Three' });
    await signIn('STU/TT/3', PASSWORD);
    await addRoute(
      new Request('http://localhost/api/my-timetable/entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dayOfWeek: 0,
          startTime: '08:00',
          endTime: '09:00',
          courseTitle: 'Private Class',
        }),
      }),
    );
    signOut();

    await registerTestStudent({ indexNumber: 'STU/TT/4', password: PASSWORD, displayName: 'Student Four' });
    await signIn('STU/TT/4', PASSWORD);
    const response = await timetableRoute();
    const data = await response.json();
    expect(data.entries).toHaveLength(0);
    void first;
  });
});