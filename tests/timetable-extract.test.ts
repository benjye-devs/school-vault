import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearDatabase, createTestDatabase, registerTestStudent, signIn, signOut } from './helpers';
import { POST as extractRoute } from '@/app/api/my-timetable/extract/route';
import { pdfFile } from './helpers';

const PASSWORD = 'password123';

describe('timetable extract', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });
  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  it('returns a controlled error for a text-less PDF', async () => {
    await registerTestStudent({ indexNumber: 'STU/EXT/1', password: PASSWORD, displayName: 'Extract Student' });
    await signIn('STU/EXT/1', PASSWORD);

    const form = new FormData();
    form.set('file', pdfFile('empty.pdf'));
    const response = await extractRoute(new Request('http://localhost/api/my-timetable/extract', { method: 'POST', body: form }));
    const data = await response.json();
    expect(response.status).toBe(201);
    expect(data.entries).toHaveLength(0);
    expect(Array.isArray(data.warnings)).toBe(true);
  });

  it('rejects a corrupted PDF upload with HTTP 400', async () => {
    await registerTestStudent({ indexNumber: 'STU/EXT/2', password: PASSWORD, displayName: 'Extract Student 2' });
    await signIn('STU/EXT/2', PASSWORD);

    const form = new FormData();
    form.set('file', new File([Buffer.from('not-a-pdf')], 'corrupted.pdf', { type: 'application/pdf' }));
    const response = await extractRoute(new Request('http://localhost/api/my-timetable/extract', { method: 'POST', body: form }));
    expect(response.status).toBe(400);
  });
});