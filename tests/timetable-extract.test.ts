import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDatabase, createTestDatabase, registerTestStudent, signIn, signOut } from './helpers';
import { POST as extractRoute } from '@/app/api/my-timetable/extract/route';
import { pdfFile, textPdf } from './helpers';
import * as aiProvider from '@/server/ai/provider';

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

  it('rejects timetable files larger than 4 MB with HTTP 400', async () => {
    await registerTestStudent({ indexNumber: 'STU/EXT/3', password: PASSWORD, displayName: 'Extract Student 3' });
    await signIn('STU/EXT/3', PASSWORD);

    const oversized = Buffer.alloc(4 * 1024 * 1024 + 16, 0x20);
    oversized.write('%PDF-1.4\n', 0, 'latin1');
    const form = new FormData();
    form.set('file', new File([oversized], 'huge.pdf', { type: 'application/pdf' }));
    const response = await extractRoute(new Request('http://localhost/api/my-timetable/extract', { method: 'POST', body: form }));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.error).toMatch(/4 MB/i);
  });

  it('extracts structured classes via the AI provider when configured', async () => {
    await registerTestStudent({ indexNumber: 'STU/EXT/4', password: PASSWORD, displayName: 'Extract Student 4' });
    await signIn('STU/EXT/4', PASSWORD);

    vi.spyOn(aiProvider, 'aiConfigured').mockReturnValue(true);
    // The service now goes through runAiStructured, which returns the parsed
    // value directly (no { text } envelope).
    const runSpy = vi.spyOn(aiProvider, 'runAiStructured').mockResolvedValue({
      entries: [
        {
          dayOfWeek: 0,
          startTime: '08:00',
          endTime: '10:00',
          courseCode: 'CS 101',
          courseTitle: 'Algorithms',
          venue: 'Room B12',
          lecturer: 'Dr. Mensah',
          uncertain: false,
        },
      ],
      warnings: [],
    });

    try {
      const form = new FormData();
      form.set('file', pdfFile('timetable.pdf', textPdf('Monday 08:00 to 10:00 CS 101 Algorithms in Room B12 with Dr Mensah. Tuesday 10:00 to 12:00 CS 102 Data Structures in Room A1.')));
      const response = await extractRoute(new Request('http://localhost/api/my-timetable/extract', { method: 'POST', body: form }));
      expect(response.status).toBe(201);
      const data = await response.json();
      expect(data.entries).toHaveLength(1);
      expect(runSpy).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(runSpy.mock.calls[0][0].input)).toContain('Monday 08:00');
      expect(data.entries[0]).toMatchObject({
        dayOfWeek: 0,
        startTime: '08:00',
        endTime: '10:00',
        courseCode: 'CS 101',
        courseTitle: 'Algorithms',
        venue: 'Room B12',
        lecturer: 'Dr. Mensah',
      });
    } finally {
      vi.restoreAllMocks();
    }
  });
});