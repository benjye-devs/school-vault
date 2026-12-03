/**
 * Large-file uploads.
 *
 * Browsers send files above the hosting provider's request-body limit straight
 * to private storage with a signed URL, then the application records the
 * material. These tests exercise the preparation and finalisation halves of
 * that flow against the local filesystem driver.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  appointRepresentative,
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  registerTestStudent,
  samplePdf,
  signIn,
  signOut,
} from './helpers';
import { POST as prepareRoute } from '@/app/api/materials/upload-url/route';
import { POST as finaliseRoute } from '@/app/api/materials/finalize/route';
import { POST as timetablePrepareRoute } from '@/app/api/timetables/upload-url/route';
import { POST as timetableFinaliseRoute } from '@/app/api/timetables/finalize/route';
import { POST as createAssignmentRoute } from '@/app/api/assignments/route';
import { POST as attachmentPrepareRoute } from '@/app/api/assignments/[id]/attachments/upload-url/route';
import { POST as attachmentFinaliseRoute } from '@/app/api/assignments/[id]/attachments/finalize/route';
import { buildAssignmentPath, buildMaterialPath, buildTimetablePath, getStorage } from '@/server/storage';
import { withOwner } from '@/server/db/client';

const PASSWORD = 'password123';
const storedPaths: string[] = [];

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function details(courseId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    courseId,
    title: 'Week 8 — Transactions',
    topic: null,
    description: null,
    lecturerName: null,
    academicYear: '2025/2026',
    semester: 1,
    filename: 'transactions.pdf',
    type: 'application/pdf',
    ...overrides,
  };
}

async function putObject(
  path: string,
  bytes: Buffer,
  contentType = 'application/pdf',
): Promise<void> {
  await getStorage().put(path, bytes, contentType);
  storedPaths.push(path);
}

/** A minimal MP4 header: box length, then the `ftyp` box the policy looks for. */
function sampleMp4(size = 4096): Buffer {
  const header = Buffer.alloc(32);
  header.writeUInt32BE(24, 0);
  header.write('ftypisom', 4, 'ascii');
  header.write('isomiso2', 12, 'ascii');
  return Buffer.concat([header, Buffer.alloc(Math.max(size - header.length, 0))]);
}

afterEach(async () => {
  const storage = getStorage();
  await Promise.all(storedPaths.splice(0).map((path) => storage.remove(path).catch(() => undefined)));
});

describe('direct uploads for large files', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  it('prepares a signed upload and records the finished file', async () => {
    const admin = await createAccount({
      indexNumber: 'ADMIN/601',
      password: PASSWORD,
      role: 'admin',
    });
    const courseId = await createCourse({ courseName: 'Database Systems', courseCode: 'CSC401' });
    const bytes = samplePdf('direct');
    const materialId = randomUUID();
    const path = buildMaterialPath(courseId, materialId, 'pdf');

    await signIn('ADMIN/601', PASSWORD);

    // The local driver has no browser-facing storage, so the client falls back
    // to the multipart route. That is what `direct: false` tells it.
    const prepared = await prepareRoute(
      jsonRequest('http://localhost/api/materials/upload-url', {
        ...details(courseId),
        size: bytes.length,
      }),
    );
    expect(prepared.status).toBe(200);
    expect((await prepared.json()).direct).toBe(false);

    // Simulate the browser having written the object to storage.
    await putObject(path, bytes);

    const finished = await finaliseRoute(
      jsonRequest('http://localhost/api/materials/finalize', {
        ...details(courseId),
        materialId,
        size: bytes.length,
      }),
    );
    expect(finished.status).toBe(201);
    const payload = await finished.json();
    expect(payload.material.id).toBe(materialId);
    expect(payload.material.status).toBe('pending');
    expect(payload.material.fileSize).toBe(bytes.length);
    expect(payload.material.storagePath).toBe(path);
    expect(admin.id).toBeTruthy();
  });

  it('does not delete the file when finalisation is retried', async () => {
    await createAccount({ indexNumber: 'ADMIN/608', password: PASSWORD, role: 'admin' });
    const courseId = await createCourse({ courseName: 'Data Structures', courseCode: 'CSC407' });
    const materialId = randomUUID();
    const path = buildMaterialPath(courseId, materialId, 'pdf');
    const bytes = samplePdf('retry');

    await signIn('ADMIN/608', PASSWORD);
    await putObject(path, bytes);

    const body = {
      ...details(courseId),
      materialId,
      size: bytes.length,
    };

    const first = await finaliseRoute(
      jsonRequest('http://localhost/api/materials/finalize', body),
    );
    expect(first.status).toBe(201);

    const retry = await finaliseRoute(
      jsonRequest('http://localhost/api/materials/finalize', body),
    );
    expect(retry.status).toBe(201);
    expect((await retry.json()).material.id).toBe(materialId);
    expect(await getStorage().exists(path)).toBe(true);

    const rows = await withOwner(async (tx) => {
      const result = await tx.query<{ n: number | string }>(
        'SELECT count(*)::int AS n FROM public.materials WHERE id = $1',
        [materialId],
      );
      return Number(result.rows[0]?.n ?? 0);
    });
    expect(rows).toBe(1);
  });

  it('refuses to finalise when the uploaded file is missing', async () => {
    await createAccount({ indexNumber: 'ADMIN/602', password: PASSWORD, role: 'admin' });
    const courseId = await createCourse({ courseName: 'Networks', courseCode: 'CSC402' });
    const bytes = samplePdf('missing');

    await signIn('ADMIN/602', PASSWORD);

    const response = await finaliseRoute(
      jsonRequest('http://localhost/api/materials/finalize', {
        ...details(courseId),
        materialId: randomUUID(),
        size: bytes.length,
      }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/could not be found/i);
  });

  it('deletes an object whose contents do not match the extension', async () => {
    await createAccount({ indexNumber: 'ADMIN/603', password: PASSWORD, role: 'admin' });
    const courseId = await createCourse({ courseName: 'Security', courseCode: 'CSC403' });
    const materialId = randomUUID();
    const path = buildMaterialPath(courseId, materialId, 'pdf');
    const fake = Buffer.from('<html><body>not a pdf</body></html>');

    await signIn('ADMIN/603', PASSWORD);
    await putObject(path, fake);

    const response = await finaliseRoute(
      jsonRequest('http://localhost/api/materials/finalize', {
        ...details(courseId),
        materialId,
        size: fake.length,
      }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/do not match/i);
    expect(await getStorage().exists(path)).toBe(false);

    const rows = await withOwner(async (tx) => {
      const result = await tx.query<{ n: number | string }>(
        'SELECT count(*)::int AS n FROM public.materials WHERE id = $1',
        [materialId],
      );
      return Number(result.rows[0]?.n ?? 0);
    });
    expect(rows).toBe(0);
  });

  it('deletes an object when its real size differs from the declared size', async () => {
    await createAccount({ indexNumber: 'ADMIN/604', password: PASSWORD, role: 'admin' });
    const courseId = await createCourse({ courseName: 'Operating Systems', courseCode: 'CSC404' });
    const materialId = randomUUID();
    const path = buildMaterialPath(courseId, materialId, 'pdf');
    const bytes = samplePdf('size');

    await signIn('ADMIN/604', PASSWORD);
    await putObject(path, bytes);

    const response = await finaliseRoute(
      jsonRequest('http://localhost/api/materials/finalize', {
        ...details(courseId),
        materialId,
        // Claim a different size from the object that actually reached storage.
        size: bytes.length + 64,
      }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/size/i);
    expect(await getStorage().exists(path)).toBe(false);
  });

  it('refuses preparation from a student and an oversized file', async () => {
    await createAccount({ indexNumber: 'ADMIN/605', password: PASSWORD, role: 'admin' });
    const courseId = await createCourse({ courseName: 'Algorithms', courseCode: 'CSC405' });
    await registerTestStudent({
      indexNumber: 'CSC/2021/605',
      password: PASSWORD,
      displayName: 'Ordinary Student',
    });

    signOut();
    await signIn('CSC/2021/605', PASSWORD);
    const denied = await prepareRoute(
      jsonRequest('http://localhost/api/materials/upload-url', {
        ...details(courseId),
        size: 1024,
      }),
    );
    expect(denied.status).toBe(403);

    signOut();
    await signIn('ADMIN/605', PASSWORD);
    const tooLarge = await prepareRoute(
      jsonRequest('http://localhost/api/materials/upload-url', {
        ...details(courseId),
        size: 26 * 1024 * 1024,
      }),
    );
    expect(tooLarge.status).toBe(400);
    expect((await tooLarge.json()).error).toMatch(/too large/i);
  });

  it('refuses finalisation from a student or another course’s representative', async () => {
    const admin = await createAccount({
      indexNumber: 'ADMIN/606',
      password: PASSWORD,
      role: 'admin',
    });
    const rep = await registerTestStudent({
      indexNumber: 'CSC/2021/606',
      password: PASSWORD,
      displayName: 'Rep Student',
    });
    const student = await registerTestStudent({
      indexNumber: 'CSC/2021/607',
      password: PASSWORD,
      displayName: 'Ordinary Student',
    });
    const courseA = await createCourse({ courseName: 'Compilers', courseCode: 'CSC406' });
    const courseB = await createCourse({ courseName: 'Physics', courseCode: 'PHY101' });
    await appointRepresentative(rep.id, [courseA], admin.id);

    signOut();
    await signIn('CSC/2021/607', PASSWORD);
    const asStudent = await finaliseRoute(
      jsonRequest('http://localhost/api/materials/finalize', {
        ...details(courseA),
        materialId: randomUUID(),
        size: 1024,
      }),
    );
    expect(asStudent.status).toBe(403);

    signOut();
    await signIn('CSC/2021/606', PASSWORD);
    const asOtherCourseRep = await finaliseRoute(
      jsonRequest('http://localhost/api/materials/finalize', {
        ...details(courseB),
        materialId: randomUUID(),
        size: 1024,
      }),
    );
    expect(asOtherCourseRep.status).toBe(403);
    expect(student.id).toBeTruthy();
  });

  it('records a video uploaded directly to storage', async () => {
    await createAccount({ indexNumber: 'ADMIN/611', password: PASSWORD, role: 'admin' });
    const courseId = await createCourse({ courseName: 'Programming', courseCode: 'PPS101' });
    const bytes = sampleMp4(8192);
    const materialId = randomUUID();
    const path = buildMaterialPath(courseId, materialId, 'mp4');

    await signIn('ADMIN/611', PASSWORD);

    const prepared = await prepareRoute(
      jsonRequest('http://localhost/api/materials/upload-url', {
        ...details(courseId, { filename: 'lecture.mp4', type: 'video/mp4' }),
        size: bytes.length,
      }),
    );
    expect(prepared.status).toBe(200);

    await putObject(path, bytes, 'video/mp4');

    const finished = await finaliseRoute(
      jsonRequest('http://localhost/api/materials/finalize', {
        ...details(courseId, { filename: 'lecture.mp4', type: 'video/mp4' }),
        materialId,
        size: bytes.length,
      }),
    );
    expect(finished.status).toBe(201);
    const payload = await finished.json();
    expect(payload.material.fileType).toBe('video/mp4');
    expect(payload.material.fileSize).toBe(bytes.length);
    expect(payload.material.storagePath).toBe(path);
  });

  it('rejects a file that claims to be a video but is not one', async () => {
    await createAccount({ indexNumber: 'ADMIN/612', password: PASSWORD, role: 'admin' });
    const courseId = await createCourse({ courseName: 'Programming', courseCode: 'PPS102' });
    const materialId = randomUUID();
    const path = buildMaterialPath(courseId, materialId, 'mp4');
    const fake = Buffer.from('<html><body>not a video</body></html>');

    await signIn('ADMIN/612', PASSWORD);
    await putObject(path, fake, 'video/mp4');

    const response = await finaliseRoute(
      jsonRequest('http://localhost/api/materials/finalize', {
        ...details(courseId, { filename: 'lecture.mp4', type: 'video/mp4' }),
        materialId,
        size: fake.length,
      }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/do not match/i);
    expect(await getStorage().exists(path)).toBe(false);
  });

  it('gives videos a larger ceiling than documents', async () => {
    await createAccount({ indexNumber: 'ADMIN/613', password: PASSWORD, role: 'admin' });
    const courseId = await createCourse({ courseName: 'Programming', courseCode: 'PPS103' });
    await signIn('ADMIN/613', PASSWORD);

    const video = (size: number) =>
      prepareRoute(
        jsonRequest('http://localhost/api/materials/upload-url', {
          ...details(courseId, { filename: 'lecture.mp4', type: 'video/mp4' }),
          size,
        }),
      );

    // 40 MB is above the document limit but well inside the video limit.
    expect((await video(40 * 1024 * 1024)).status).toBe(200);

    const tooBigVideo = await video(51 * 1024 * 1024);
    expect(tooBigVideo.status).toBe(400);
    expect((await tooBigVideo.json()).error).toMatch(/video is too large/i);

    // The document ceiling has not moved.
    const tooBigDocument = await prepareRoute(
      jsonRequest('http://localhost/api/materials/upload-url', {
        ...details(courseId, { filename: 'notes.pdf', type: 'application/pdf' }),
        size: 26 * 1024 * 1024,
      }),
    );
    expect(tooBigDocument.status).toBe(400);
    expect((await tooBigDocument.json()).error).toMatch(/too large/i);
  });

  it('records a timetable uploaded directly to storage and refuses a student', async () => {
    await createAccount({ indexNumber: 'ADMIN/609', password: PASSWORD, role: 'admin' });
    await registerTestStudent({
      indexNumber: 'CSC/2021/609',
      password: PASSWORD,
      displayName: 'Ordinary Student',
    });

    await signIn('ADMIN/609', PASSWORD);
    const bytes = samplePdf('timetable');
    const timetableId = randomUUID();
    const path = buildTimetablePath(timetableId, 'pdf');

    const prepared = await timetablePrepareRoute(
      jsonRequest('http://localhost/api/timetables/upload-url', {
        filename: 'timetable.pdf',
        size: bytes.length,
        type: 'application/pdf',
      }),
    );
    expect(prepared.status).toBe(200);
    expect((await prepared.json()).direct).toBe(false);

    await putObject(path, bytes);

    const finished = await timetableFinaliseRoute(
      jsonRequest('http://localhost/api/timetables/finalize', {
        timetableId,
        academicYear: '2025/2026',
        semester: 1,
        title: 'Semester 1 timetable',
        description: null,
        filename: 'timetable.pdf',
        size: bytes.length,
        type: 'application/pdf',
      }),
    );
    expect(finished.status).toBe(201);
    const payload = await finished.json();
    expect(payload.timetable.id).toBe(timetableId);
    expect(payload.timetable.status).toBe('active');
    expect(payload.timetable.fileSize).toBe(bytes.length);

    signOut();
    await signIn('CSC/2021/609', PASSWORD);
    const denied = await timetablePrepareRoute(
      jsonRequest('http://localhost/api/timetables/upload-url', {
        filename: 'timetable.pdf',
        size: bytes.length,
        type: 'application/pdf',
      }),
    );
    expect(denied.status).toBe(403);
  });

  it('records an assignment attachment uploaded directly to storage', async () => {
    await createAccount({ indexNumber: 'ADMIN/610', password: PASSWORD, role: 'admin' });
    const courseId = await createCourse({ courseName: 'Software Engineering', courseCode: 'CSC410' });

    await signIn('ADMIN/610', PASSWORD);
    const created = await createAssignmentRoute(
      jsonRequest('http://localhost/api/assignments', {
        courseId,
        title: 'Week 5 — Requirements',
        instructions: 'Draft the requirements section and bring it to the tutorial.',
        dueOn: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        publish: false,
      }),
    );
    expect(created.status).toBe(201);
    const assignmentId = (await created.json()).assignment.id as string;

    const bytes = samplePdf('requirements');
    const attachmentId = randomUUID();
    const path = buildAssignmentPath(assignmentId, attachmentId, 'pdf');
    const context = { params: Promise.resolve({ id: assignmentId }) };

    const prepared = await attachmentPrepareRoute(
      jsonRequest(`http://localhost/api/assignments/${assignmentId}/attachments/upload-url`, {
        filename: 'requirements.pdf',
        size: bytes.length,
        type: 'application/pdf',
      }),
      context,
    );
    expect(prepared.status).toBe(200);
    expect((await prepared.json()).direct).toBe(false);

    await putObject(path, bytes);

    const finished = await attachmentFinaliseRoute(
      jsonRequest(`http://localhost/api/assignments/${assignmentId}/attachments/finalize`, {
        attachmentId,
        filename: 'requirements.pdf',
        size: bytes.length,
        type: 'application/pdf',
      }),
      context,
    );
    expect(finished.status).toBe(201);
    const payload = await finished.json();
    expect(payload.attachment.id).toBe(attachmentId);
    expect(payload.attachment.fileSize).toBe(bytes.length);
    expect(payload.attachment.originalFilename).toBe('requirements.pdf');
  });
});
