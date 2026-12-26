/**
 * Timetable publishing and replacement workflow.
 *
 * The timetable is a document: administrators publish immediately, course
 * representatives propose a replacement that needs approval, and every
 * replacement keeps the previous version in the history.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appointRepresentative,
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  pdfFile,
  registerTestStudent,
  signIn,
  signOut,
  textPdf,
} from './helpers';
import { aiRequests, installAiFetchMock, queueAiResponse, resetAiMock } from './ai-mock';
import {
  addPublishedTimetableEntry,
  deletePublishedTimetableEntry,
  getActivePublishedTimetableEntries,
  updatePublishedTimetableEntry,
} from '@/server/services/timetables';
import type { Actor } from '@/lib/types';

import { GET as listRoute, POST as uploadRoute } from '@/app/api/timetables/route';
import { GET as detailRoute } from '@/app/api/timetables/[id]/route';
import { POST as approveRoute } from '@/app/api/timetables/[id]/approve/route';
import { POST as rejectRoute } from '@/app/api/timetables/[id]/reject/route';
import { GET as fileRoute } from '@/app/api/timetables/[id]/file/route';

const PASSWORD = 'password123';

function uploadRequest(fields: Record<string, string>, file?: File): Request {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  if (file) form.set('file', file);
  return new Request('http://localhost/api/timetables', { method: 'POST', body: form });
}

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function params(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

function fields(extra: Record<string, string> = {}): Record<string, string> {
  return {
    academicYear: '2024/2025',
    semester: '1',
    title: 'Semester 1 timetable',
    ...extra,
  };
}

function xlsxFile(name = 'timetable.xlsx'): File {
  // The upload policy checks the ZIP signature shared by modern Office files.
  return new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x00, 0x00])], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

async function board(): Promise<{
  active: { id: string; title: string } | null;
  awaitingReview: Array<{ id: string; title: string }>;
  myProposals: Array<{ id: string; title: string; status: string; moderationFeedback: string | null }>;
  history: Array<{ id: string; title: string }>;
}> {
  const response = await listRoute();
  expect(response.status).toBe(200);
  return response.json();
}

interface Fixture {
  admin: Actor;
  rep: Actor;
  student: Actor;
}

async function fixture(): Promise<Fixture> {
  const adminAccount = await createAccount({
    indexNumber: 'ADMIN/TT1',
    password: PASSWORD,
    displayName: 'Timetable Admin',
    role: 'admin',
  });
  const repAccount = await registerTestStudent({
    indexNumber: 'CSC/2024/101',
    password: PASSWORD,
    displayName: 'Course Rep',
  });
  const studentAccount = await registerTestStudent({
    indexNumber: 'CSC/2024/102',
    password: PASSWORD,
    displayName: 'Student',
  });
  const courseId = await createCourse({ courseName: 'Database Systems' });
  await appointRepresentative(repAccount.id, [courseId], adminAccount.id);

  signOut();
  const admin = await signIn('ADMIN/TT1', PASSWORD);
  signOut();
  const rep = await signIn('CSC/2024/101', PASSWORD);
  signOut();
  const student = await signIn('CSC/2024/102', PASSWORD);
  signOut();

  return { admin, rep, student };
}

describe('timetables', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  it('publishes an administrator document and keeps replaced versions', async () => {
    await fixture();

    await signIn('ADMIN/TT1', PASSWORD);
    const first = await uploadRoute(
      uploadRequest(fields({ title: 'Timetable v1' }), pdfFile('timetable-v1.pdf')),
    );
    expect(first.status).toBe(201);
    const firstPayload = await first.json();
    expect(firstPayload.timetable.status).toBe('active');
    expect(firstPayload.timetable.publishedAt).toBeTruthy();

    signOut();
    await signIn('CSC/2024/102', PASSWORD);
    let current = await board();
    expect(current.active?.title).toBe('Timetable v1');
    expect(current.history).toHaveLength(0);

    signOut();
    await signIn('ADMIN/TT1', PASSWORD);
    const second = await uploadRoute(
      uploadRequest(
        fields({ title: 'Timetable v2', semester: '2' }),
        pdfFile('timetable-v2.pdf'),
      ),
    );
    expect(second.status).toBe(201);

    signOut();
    await signIn('CSC/2024/102', PASSWORD);
    current = await board();
    expect(current.active?.title).toBe('Timetable v2');
    expect(current.history.map((row) => row.title)).toEqual(['Timetable v1']);

    // Students can still open the replaced document from the history.
    const oldFile = await fileRoute(
      new Request(`http://localhost/api/timetables/${current.history[0].id}/file`),
      params(current.history[0].id),
    );
    expect(oldFile.status).toBe(200);
    expect(oldFile.headers.get('content-type')).toBe('application/pdf');
  });

  it('hides a representative proposal until an administrator approves it', async () => {
    const { rep } = await fixture();

    await signIn('ADMIN/TT1', PASSWORD);
    await uploadRoute(
      uploadRequest(fields({ title: 'Official v1' }), pdfFile('official-v1.pdf')),
    );

    signOut();
    await signIn('CSC/2024/101', PASSWORD);
    const proposal = await uploadRoute(
      uploadRequest(
        fields({ title: 'Corrected v2', description: 'Monday moved to Room 4.' }),
        pdfFile('corrected-v2.pdf'),
      ),
    );
    expect(proposal.status).toBe(201);
    const proposed = await proposal.json();
    expect(proposed.timetable.status).toBe('pending');
    expect(proposed.timetable.uploadedBy).toBe(rep.id);

    // The representative sees their own proposal status.
    let repBoard = await board();
    expect(repBoard.myProposals.map((row) => row.title)).toEqual(['Corrected v2']);

    // Students neither see the proposal nor can open its file.
    signOut();
    await signIn('CSC/2024/102', PASSWORD);
    const studentBoard = await board();
    expect(studentBoard.active?.title).toBe('Official v1');
    expect(studentBoard.awaitingReview).toHaveLength(0);

    const hiddenDetail = await detailRoute(
      new Request(`http://localhost/api/timetables/${proposed.timetable.id}`),
      params(proposed.timetable.id),
    );
    expect(hiddenDetail.status).toBe(404);
    const hiddenFile = await fileRoute(
      new Request(`http://localhost/api/timetables/${proposed.timetable.id}/file`),
      params(proposed.timetable.id),
    );
    expect(hiddenFile.status).toBe(404);

    // The administrator reviews and approves it.
    signOut();
    await signIn('ADMIN/TT1', PASSWORD);
    const adminBoard = await board();
    expect(adminBoard.awaitingReview.map((row) => row.title)).toEqual(['Corrected v2']);

    const approved = await approveRoute(
      new Request(`http://localhost/api/timetables/${proposed.timetable.id}/approve`, {
        method: 'POST',
      }),
      params(proposed.timetable.id),
    );
    expect(approved.status).toBe(200);
    const approvedPayload = await approved.json();
    expect(approvedPayload.timetable.status).toBe('active');

    signOut();
    await signIn('CSC/2024/102', PASSWORD);
    const after = await board();
    expect(after.active?.title).toBe('Corrected v2');
    expect(after.history.map((row) => row.title)).toEqual(['Official v1']);

    signOut();
    await signIn('CSC/2024/101', PASSWORD);
    repBoard = await board();
    expect(repBoard.myProposals).toHaveLength(0);
  });

  it('returns a rejected proposal to its author with feedback', async () => {
    await fixture();

    await signIn('CSC/2024/101', PASSWORD);
    const proposal = await uploadRoute(
      uploadRequest(fields({ title: 'Draft proposal' }), pdfFile('draft.pdf')),
    );
    const proposed = await proposal.json();

    signOut();
    await signIn('ADMIN/TT1', PASSWORD);
    const rejected = await rejectRoute(
      jsonRequest(`http://localhost/api/timetables/${proposed.timetable.id}/reject`, {
        feedback: 'Please use the updated faculty template.',
      }),
      params(proposed.timetable.id),
    );
    expect(rejected.status).toBe(200);
    const rejectedPayload = await rejected.json();
    expect(rejectedPayload.timetable.status).toBe('rejected');

    signOut();
    await signIn('CSC/2024/101', PASSWORD);
    const repBoard = await board();
    expect(repBoard.myProposals).toHaveLength(1);
    expect(repBoard.myProposals[0].status).toBe('rejected');
    expect(repBoard.myProposals[0].moderationFeedback).toBe(
      'Please use the updated faculty template.',
    );
  });

  it('accepts XLSX and rejects formats outside the timetable policy', async () => {
    await fixture();

    await signIn('ADMIN/TT1', PASSWORD);
    const spreadsheet = await uploadRoute(
      uploadRequest(fields({ title: 'Spreadsheet timetable' }), xlsxFile()),
    );
    expect(spreadsheet.status).toBe(201);
    const payload = await spreadsheet.json();
    expect(payload.timetable.status).toBe('active');
    expect(payload.timetable.fileType).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );

    const unsupported = await uploadRoute(
      uploadRequest(
        fields({ title: 'Word timetable' }),
        new File([new Uint8Array([1, 2, 3, 4])], 'timetable.docx', {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        }),
      ),
    );
    expect(unsupported.status).toBe(400);
    const error = await unsupported.json();
    expect(error.error).toMatch(/PDF, PNG, JPEG or XLSX/i);

    // Students may not upload at all.
    signOut();
    await signIn('CSC/2024/102', PASSWORD);
    const studentUpload = await uploadRoute(
      uploadRequest(fields({ title: 'Student upload' }), pdfFile()),
    );
    expect(studentUpload.status).toBe(403);
  });

  it('does not let a representative publish an active timetable through the API', async () => {
    await fixture();

    await signIn('CSC/2024/101', PASSWORD);
    await uploadRoute(
      uploadRequest(fields({ title: 'Rep proposal' }), pdfFile('rep.pdf')),
    );
    const repBoard = await board();
    expect(repBoard.active).toBeNull();
    expect(repBoard.myProposals).toHaveLength(1);
  });

  it('extracts structured entries from the published document once, then serves them from cache', async () => {
    const fx = await fixture();

    await signIn('ADMIN/TT1', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(
        fields({ title: 'Official timetable' }),
        pdfFile(
          'official.pdf',
          textPdf('Monday 08:00 to 10:00 CS 101 Algorithms in Room B12 with Dr Mensah.'),
        ),
      ),
    );
    expect(uploaded.status).toBe(201);
    signOut();

    installAiFetchMock();
    resetAiMock();
    process.env.AI_API_KEY = 'test-ai-key';
    try {
      // Cache-only read before any extraction: nothing stored yet.
      expect(await getActivePublishedTimetableEntries(fx.student, { extractIfMissing: false })).toEqual([]);

      queueAiResponse(
        JSON.stringify({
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
        }),
      );

      const first = await getActivePublishedTimetableEntries(fx.student, { extractIfMissing: true });
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({
        dayOfWeek: 0,
        startTime: '08:00',
        endTime: '10:00',
        courseCode: 'CS 101',
        courseTitle: 'Algorithms',
        venue: 'Room B12',
      });
      expect(aiRequests).toHaveLength(1);

      // Second read (another member, extraction enabled) hits the cache:
      // no further AI call is made.
      const second = await getActivePublishedTimetableEntries(fx.rep, { extractIfMissing: true });
      expect(second).toHaveLength(1);
      expect(second[0].courseTitle).toBe('Algorithms');
      expect(aiRequests).toHaveLength(1);
    } finally {
      delete process.env.AI_API_KEY;
      vi.unstubAllGlobals();
      resetAiMock();
    }
  });

  it('lets the rep/admin type classes in manually and shows them to everyone, without any upload', async () => {
    const fx = await fixture();

    // Students cannot enter the official timetable themselves.
    await expect(
      addPublishedTimetableEntry(fx.student, {
        dayOfWeek: 0,
        startTime: '08:00',
        endTime: '10:00',
        courseTitle: 'Algorithms',
      }),
    ).rejects.toThrow(/class representative or an administrator/i);

    // The rep types in a class before any document has been published.
    const added = await addPublishedTimetableEntry(fx.rep, {
      dayOfWeek: 0,
      startTime: '08:00',
      endTime: '10:00',
      courseTitle: 'Algorithms',
      courseCode: 'CS 101',
      venue: 'Room B12',
      lecturer: 'Dr. Mensah',
    });
    expect(added).toMatchObject({
      courseTitle: 'Algorithms',
      source: 'manual',
      venue: 'Room B12',
    });

    // Every member sees it immediately (cache-only read, no extraction).
    const forStudent = await getActivePublishedTimetableEntries(fx.student, {
      extractIfMissing: false,
    });
    expect(forStudent).toHaveLength(1);
    expect(forStudent[0].courseTitle).toBe('Algorithms');

    // The admin can correct it...
    const updated = await updatePublishedTimetableEntry(fx.admin, added.id, {
      venue: 'Room C4',
      startTime: '09:00',
    });
    expect(updated.venue).toBe('Room C4');
    expect(updated.startTime).toBe('09:00');

    // ...and the rep can remove it for everyone.
    await deletePublishedTimetableEntry(fx.rep, added.id);
    expect(
      await getActivePublishedTimetableEntries(fx.student, { extractIfMissing: false }),
    ).toEqual([]);
  });

  it('manual entries replace the auto-extracted copy of the same class', async () => {
    const fx = await fixture();

    await signIn('ADMIN/TT1', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(
        fields({ title: 'Official timetable' }),
        pdfFile(
          'official.pdf',
          textPdf('Monday 08:00 to 10:00 CS 101 Algorithms in Room B12 with Dr Mensah.'),
        ),
      ),
    );
    expect(uploaded.status).toBe(201);
    signOut();

    installAiFetchMock();
    resetAiMock();
    process.env.AI_API_KEY = 'test-ai-key';
    try {
      queueAiResponse(
        JSON.stringify({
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
        }),
      );
      const extracted = await getActivePublishedTimetableEntries(fx.student, {
        extractIfMissing: true,
      });
      expect(extracted).toHaveLength(1);
      expect(extracted[0].source).toBe('extracted');

      // The rep corrects the room by typing the class in; no duplicate appears.
      const manual = await addPublishedTimetableEntry(fx.rep, {
        dayOfWeek: 0,
        startTime: '08:00',
        endTime: '10:00',
        courseTitle: 'Algorithms',
        courseCode: 'CS 101',
        venue: 'Main Hall',
        lecturer: 'Dr. Mensah',
      });
      expect(manual.source).toBe('manual');

      const all = await getActivePublishedTimetableEntries(fx.student, {
        extractIfMissing: false,
      });
      expect(all).toHaveLength(1);
      expect(all[0].venue).toBe('Main Hall');
    } finally {
      delete process.env.AI_API_KEY;
      vi.unstubAllGlobals();
      resetAiMock();
    }
  });
});
