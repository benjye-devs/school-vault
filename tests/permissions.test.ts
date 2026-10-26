/**
 * The permission matrix, exercised end to end.
 *
 * These are the acceptance tests from section 7 of the specification. Each one
 * drives the real route handler, with the real session cookie and the real
 * row-level security policies underneath.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
} from './helpers';
import { ROLE_NAV } from '@/lib/navigation';
import { withActor, withOwner } from '@/server/db/client';
import { canUploadIntoCourse } from '@/server/auth/guards';
import { listMaterials, getMaterial, listCourseTopics, listTopicsForCourses, UNFILED_TOPIC } from '@/server/services/materials';
import type { Actor } from '@/lib/types';

import { POST as uploadRoute, GET as listRoute } from '@/app/api/materials/route';
import { POST as approveRoute } from '@/app/api/materials/[id]/approve/route';
import { POST as rejectRoute } from '@/app/api/materials/[id]/reject/route';
import { GET as fileRoute } from '@/app/api/materials/[id]/file/route';
import { POST as requestsRoute } from '@/app/api/requests/route';
import { PATCH as profileRoute, DELETE as deleteProfileRoute } from '@/app/api/admin/profiles/[id]/route';
import { POST as repsRoute } from '@/app/api/admin/representatives/route';
import { DELETE as revokeRoute } from '@/app/api/admin/representatives/[id]/route';
import { GET as repsListRoute } from '@/app/api/admin/representatives/route';
import { DELETE as deleteMaterialRoute, PATCH as patchMaterialRoute } from '@/app/api/materials/[id]/route';
import { GET as slidesRoute } from '@/app/api/materials/[id]/slides/route';
import { GET as slideMediaRoute } from '@/app/api/materials/[id]/slide-media/route';
import { pptxBuffer } from './office';

const PASSWORD = 'password123';

function uploadRequest(fields: Record<string, string>, file?: File): Request {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  if (file) form.set('file', file);
  return new Request('http://localhost/api/materials', { method: 'POST', body: form });
}

function jsonRequest(url: string, body: unknown, method = 'POST'): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function params(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

function uploadFields(courseId: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    courseId,
    title: 'Week 1 — Introduction',
    topic: 'Course outline',
    academicYear: '2024/2025',
    semester: '1',
    ...extra,
  };
}

/** A presentation that passes the upload checks and can be unpacked by the reader. */
function pptxFile(name = 'week-1.pptx'): File {
  return new File([new Uint8Array(pptxBuffer())], name, {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
}

interface Fixture {
  admin: Actor;
  adminId: string;
  rep: Actor;
  repId: string;
  student: Actor;
  studentId: string;
  courseA: string;
  courseB: string;
  assignmentId: string;
}

/** A course with an administrator, an appointed representative and a student. */
async function fixture(): Promise<Fixture> {
  const adminAccount = await createAccount({
    indexNumber: 'ADMIN/001',
    password: PASSWORD,
    displayName: 'Site Admin',
    role: 'admin',
  });
  const repAccount = await registerTestStudent({
    indexNumber: 'CSC/2021/010',
    password: PASSWORD,
    displayName: 'Rep Student',
  });
  const studentAccount = await registerTestStudent({
    indexNumber: 'CSC/2021/011',
    password: PASSWORD,
    displayName: 'Ordinary Student',
  });

  const courseA = await createCourse({ courseName: 'Database Systems', courseCode: 'CSC401' });
  const courseB = await createCourse({ courseName: 'Linear Algebra', courseCode: 'MAT202', semester: 2 });

  await appointRepresentative(repAccount.id, [courseA], adminAccount.id);

  const assignment = await withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `SELECT id FROM public.course_representatives
        WHERE profile_id = $1 AND course_id = $2 AND revoked_at IS NULL`,
      [repAccount.id, courseA],
    );
    return result.rows[0].id;
  });

  signOut();
  const admin = await signIn('ADMIN/001', PASSWORD);
  signOut();
  const rep = await signIn('CSC/2021/010', PASSWORD);
  signOut();
  const student = await signIn('CSC/2021/011', PASSWORD);

  return {
    admin,
    adminId: adminAccount.id,
    rep,
    repId: repAccount.id,
    student,
    studentId: studentAccount.id,
    courseA,
    courseB,
    assignmentId: assignment,
  };
}

describe('permission matrix', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  /* ---------------------------------------------------------------------- */
  /* Upload rights                                                           */
  /* ---------------------------------------------------------------------- */

  it('denies uploads from students, in the interface and through the API', async () => {
    const f = await fixture();

    // The interface: students are not offered an upload route at all.
    const studentLinks = ROLE_NAV.student.flatMap((section) =>
      section.items.map((item) => item.href),
    );
    expect(studentLinks).not.toContain('/upload');
    expect(studentLinks).not.toContain('/submissions');

    // The API: a student who forges the request is refused by the server.
    const response = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Forged upload' }), pdfFile()),
    );

    expect(response.status).toBe(403);
    const payload = await response.json();
    expect(payload.ok).toBe(false);
    expect(payload.error).toMatch(/students cannot upload/i);
  });

  it('lets a representative upload only into courses they are assigned to', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);

    const allowed = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Assigned course upload' }), pdfFile()),
    );
    expect(allowed.status).toBe(201);
    const allowedPayload = await allowed.json();
    expect(allowedPayload.material.status).toBe('pending');
    expect(allowedPayload.material.courseId).toBe(f.courseA);

    const denied = await uploadRoute(
      uploadRequest(uploadFields(f.courseB, { title: 'Unassigned course upload' }), pdfFile()),
    );
    expect(denied.status).toBe(403);
    const deniedPayload = await denied.json();
    expect(deniedPayload.error).toMatch(/not assigned|representative/i);
  });

  it('offers the course-page upload button only to those who may actually upload', async () => {
    const f = await fixture();

    // The administrator may upload anywhere, so the button appears everywhere.
    expect(await canUploadIntoCourse(f.admin, f.courseA)).toBe(true);
    expect(await canUploadIntoCourse(f.admin, f.courseB)).toBe(true);

    // The representative only for the course they hold; a student for none.
    expect(await canUploadIntoCourse(f.rep, f.courseA)).toBe(true);
    expect(await canUploadIntoCourse(f.rep, f.courseB)).toBe(false);
    expect(await canUploadIntoCourse(f.student, f.courseA)).toBe(false);

    // Revoking the assignment hides it immediately.
    signOut();
    await signIn('ADMIN/001', PASSWORD);
    const revoked = await revokeRoute(
      jsonRequest(`http://localhost/api/admin/representatives/${f.assignmentId}`, {}, 'DELETE'),
      params(f.assignmentId),
    );
    expect(revoked.status).toBe(200);

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    expect(await canUploadIntoCourse(f.rep, f.courseA)).toBe(false);
  });

  it('blocks uploads immediately once a representative assignment is revoked', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);

    const before = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Before revocation' }), pdfFile()),
    );
    expect(before.status).toBe(201);

    // The administrator revokes the assignment.
    signOut();
    await signIn('ADMIN/001', PASSWORD);
    const revoked = await revokeRoute(
      new Request(`http://localhost/api/admin/representatives/${f.assignmentId}`, {
        method: 'DELETE',
      }),
      params(f.assignmentId),
    );
    expect(revoked.status).toBe(200);

    // The representative tries again — with the same session and the same course.
    signOut();
    await signIn('CSC/2021/010', PASSWORD);

    const after = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'After revocation' }), pdfFile()),
    );
    expect(after.status).toBe(403);
  });

  /* ---------------------------------------------------------------------- */
  /* Moderation                                                              */
  /* ---------------------------------------------------------------------- */

  it('does not let a representative approve or reject any submission', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Self moderation attempt' }), pdfFile()),
    );
    expect(uploaded.status).toBe(201);
    const materialId = (await uploaded.json()).material.id as string;

    const approve = await approveRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}/approve`, {}),
      params(materialId),
    );
    expect(approve.status).toBe(403);

    const reject = await rejectRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}/reject`, { feedback: 'nope' }),
      params(materialId),
    );
    expect(reject.status).toBe(403);

    // Still pending afterwards.
    const still = await withOwner(async (tx) => {
      const result = await tx.query<{ status: string }>(
        'SELECT status FROM public.materials WHERE id = $1',
        [materialId],
      );
      return result.rows[0].status;
    });
    expect(still).toBe('pending');
  });

  it('lets a representative delete their own submission but nobody else\'s', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Rep upload' }), pdfFile()),
    );
    expect(uploaded.status).toBe(201);
    const repMaterialId = (await uploaded.json()).material.id as string;

    // An administrator's upload, in a course the representative also looks after.
    signOut();
    await signIn('ADMIN/001', PASSWORD);
    const adminUpload = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Admin upload' }), pdfFile()),
    );
    expect(adminUpload.status).toBe(201);
    const adminMaterialId = (await adminUpload.json()).material.id as string;

    signOut();
    await signIn('CSC/2021/010', PASSWORD);

    // Somebody else's material is off limits. (Pending material is only visible
    // to its uploader and administrators, so this reads as "not found" — either
    // way the representative cannot touch it.)
    const foreign = await deleteMaterialRoute(
      new Request(`http://localhost/api/materials/${adminMaterialId}`, { method: 'DELETE' }),
      params(adminMaterialId),
    );
    expect([403, 404]).toContain(foreign.status);

    // Their own submission can be withdrawn.
    const own = await deleteMaterialRoute(
      new Request(`http://localhost/api/materials/${repMaterialId}`, { method: 'DELETE' }),
      params(repMaterialId),
    );
    expect(own.status).toBe(200);

    const remaining = await withOwner(async (tx) => {
      const result = await tx.query<{ id: string }>('SELECT id FROM public.materials WHERE id = $1', [
        repMaterialId,
      ]);
      return result.rowCount;
    });
    expect(remaining).toBe(0);

    // A student still cannot delete anything.
    signOut();
    await signIn('CSC/2021/011', PASSWORD);
    const asStudent = await deleteMaterialRoute(
      new Request(`http://localhost/api/materials/${adminMaterialId}`, { method: 'DELETE' }),
      params(adminMaterialId),
    );
    expect(asStudent.status).toBe(403);
  });

  it('does not let a representative promote themselves', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);

    // Through the API, as an authenticated representative.
    const promote = await profileRoute(
      jsonRequest(
        `http://localhost/api/admin/profiles/${f.repId}`,
        { role: 'student' },
        'PATCH',
      ),
      params(f.repId),
    );
    expect(promote.status).toBe(403);

    // Even the administrator cannot grant the admin role from the web.
    signOut();
    await signIn('ADMIN/001', PASSWORD);
    const grantAdmin = await profileRoute(
      jsonRequest(
        `http://localhost/api/admin/profiles/${f.repId}`,
        { role: 'admin' },
        'PATCH',
      ),
      params(f.repId),
    );
    expect(grantAdmin.status).toBe(400);

    // And a direct UPDATE is blocked by the database trigger, not just the API.
    await expect(
      withActor(f.repId, async (tx) => {
        await tx.query(`UPDATE public.profiles SET role = 'admin' WHERE id = $1`, [f.repId]);
      }),
    ).rejects.toThrow();

    const role = await withOwner(async (tx) => {
      const result = await tx.query<{ role: string }>(
        'SELECT role FROM public.profiles WHERE id = $1',
        [f.repId],
      );
      return result.rows[0].role;
    });
    expect(role).toBe('course_rep');
  });

  it('lets an administrator approve a pending submission', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Needs approval' }), pdfFile()),
    );
    const materialId = (await uploaded.json()).material.id as string;

    signOut();
    await signIn('ADMIN/001', PASSWORD);
    const approved = await approveRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}/approve`, {}),
      params(materialId),
    );

    expect(approved.status).toBe(200);
    const payload = await approved.json();
    expect(payload.material.status).toBe('approved');
    expect(payload.material.approvedAt).toBeTruthy();
  });

  it('lets an administrator reject a submission with feedback for the uploader', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Outdated slides' }), pdfFile()),
    );
    const materialId = (await uploaded.json()).material.id as string;

    signOut();
    await signIn('ADMIN/001', PASSWORD);
    const rejected = await rejectRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}/reject`, {
        feedback: 'These are last year’s slides. Please upload the current version.',
      }),
      params(materialId),
    );

    expect(rejected.status).toBe(200);
    const payload = await rejected.json();
    expect(payload.material.status).toBe('rejected');

    // The uploader sees the feedback on their own submission.
    signOut();
    const rep = await signIn('CSC/2021/010', PASSWORD);
    const own = await getMaterial(rep, materialId);
    expect(own.status).toBe('rejected');
    expect(own.moderationFeedback).toMatch(/last year/i);
  });

  /* ---------------------------------------------------------------------- */
  /* Visibility                                                              */
  /* ---------------------------------------------------------------------- */

  it('hides pending and rejected material from students', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Not ready yet' }), pdfFile()),
    );
    const materialId = (await uploaded.json()).material.id as string;

    signOut();
    const student = await signIn('CSC/2021/011', PASSWORD);

    // Service layer.
    await expect(getMaterial(student, materialId)).rejects.toThrow();
    const list = await listMaterials(student, {});
    expect(list.items.map((item) => item.id)).not.toContain(materialId);

    // Row-level security, underneath the service.
    const visibleRows = await withActor(student.id, async (tx) => {
      const result = await tx.query<{ id: string }>('SELECT id FROM public.materials');
      return result.rows.map((row) => row.id);
    });
    expect(visibleRows).not.toContain(materialId);

    // The file endpoint refuses as well.
    const fileResponse = await fileRoute(
      new Request(`http://localhost/api/materials/${materialId}/file`),
      params(materialId),
    );
    expect(fileResponse.status).toBe(404);

    // Rejection does not make it visible either.
    signOut();
    await signIn('ADMIN/001', PASSWORD);
    const rejected = await rejectRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}/reject`, { feedback: 'No.' }),
      params(materialId),
    );
    expect(rejected.status).toBe(200);

    signOut();
    const studentAgain = await signIn('CSC/2021/011', PASSWORD);
    await expect(getMaterial(studentAgain, materialId)).rejects.toThrow();

    // Approval does.
    signOut();
    await signIn('ADMIN/001', PASSWORD);
    const approvedResponse = await approveRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}/approve`, {}),
      params(materialId),
    );
    expect(approvedResponse.status).toBe(200);

    signOut();
    const studentFinal = await signIn('CSC/2021/011', PASSWORD);
    const approved = await getMaterial(studentFinal, materialId);
    expect(approved.status).toBe('approved');
  });

  it('lets a student preview and download approved material', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Approved slides' }), pdfFile()),
    );
    const materialId = (await uploaded.json()).material.id as string;

    signOut();
    await signIn('ADMIN/001', PASSWORD);
    await approveRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}/approve`, {}),
      params(materialId),
    );

    signOut();
    await signIn('CSC/2021/011', PASSWORD);

    const inline = await fileRoute(
      new Request(`http://localhost/api/materials/${materialId}/file?disposition=inline`),
      params(materialId),
    );
    expect(inline.status).toBe(200);
    expect(inline.headers.get('content-type')).toBe('application/pdf');
    const inlineBytes = Buffer.from(await inline.arrayBuffer());
    expect(inlineBytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // Reading in the page is a view, not a download.
    const afterRead = await withOwner(async (tx) => {
      const views = await tx.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM public.material_views WHERE material_id = $1',
        [materialId],
      );
      const downloads = await tx.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM public.download_events WHERE material_id = $1',
        [materialId],
      );
      return { views: Number(views.rows[0].count), downloads: Number(downloads.rows[0].count) };
    });
    expect(afterRead.views).toBeGreaterThan(0);
    expect(afterRead.downloads).toBe(0);

    const download = await fileRoute(
      new Request(`http://localhost/api/materials/${materialId}/file?disposition=attachment`),
      params(materialId),
    );
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition') ?? '').toContain('attachment');

    // Only the explicit download is counted as one.
    const afterDownload = await withOwner(async (tx) => {
      const downloads = await tx.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM public.download_events WHERE material_id = $1',
        [materialId],
      );
      return Number(downloads.rows[0].count);
    });
    expect(afterDownload).toBe(1);
  });

  it('shows only approved material in the browse endpoint', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Pending one' }), pdfFile()),
    );

    signOut();
    await signIn('CSC/2021/011', PASSWORD);
    const response = await listRoute(new Request('http://localhost/api/materials'));
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.items).toHaveLength(0);
  });

  it('groups a course into topic folders and filters material by folder', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);

    // Two uploads share a topic (differing only in case and spacing), one is
    // filed elsewhere, and one is left unfiled.
    const shared = await uploadRoute(
      uploadRequest(
        uploadFields(f.courseA, { title: 'Joins I', topic: 'SQL joins' }),
        pdfFile(),
      ),
    );
    const sameFolder = await uploadRoute(
      uploadRequest(
        uploadFields(f.courseA, { title: 'Joins II', topic: '  sql JOINS ' }),
        pdfFile(),
      ),
    );
    const other = await uploadRoute(
      uploadRequest(
        uploadFields(f.courseA, { title: 'Keys', topic: 'Keys and constraints' }),
        pdfFile(),
      ),
    );
    const unfiled = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Loose notes', topic: '' }), pdfFile()),
    );
    expect(
      [shared, sameFolder, other, unfiled].every((response) => response.status === 201),
    ).toBe(true);

    // Approve them so an ordinary student can see the folders too.
    signOut();
    await signIn('ADMIN/001', PASSWORD);
    for (const response of [shared, sameFolder, other, unfiled]) {
      const materialId = (await response.json()).material.id as string;
      await approveRoute(
        jsonRequest(`http://localhost/api/materials/${materialId}/approve`, {}),
        params(materialId),
      );
    }

    // The folder list collapses the near-duplicate spellings.
    signOut();
    await signIn('CSC/2021/011', PASSWORD);
    const folders = await listCourseTopics(f.student, f.courseA);
    const named = folders.filter((folder) => folder.topic !== null);
    expect(named).toHaveLength(2);
    expect(named.find((folder) => folder.topic === 'Keys and constraints')?.count).toBe(1);
    // Whichever spelling won, both rows landed in the same folder.
    const joins = named.find((folder) => /joins/i.test(folder.topic ?? ''));
    expect(joins?.count).toBe(2);
    expect(folders.at(-1)?.topic).toBeNull();
    expect(folders.at(-1)?.count).toBe(1);

    // Opening a folder returns only that topic's slides.
    const inJoins = await listMaterials(f.student, { courseId: f.courseA, topic: 'SQL JOINS' });
    expect(inJoins.items.map((item) => item.title).sort()).toEqual(['Joins I', 'Joins II']);

    // The unfiled folder collects material that was never filed.
    const noTopic = await listMaterials(f.student, {
      courseId: f.courseA,
      topic: UNFILED_TOPIC,
    });
    expect(noTopic.items.map((item) => item.title)).toEqual(['Loose notes']);

    // The API exposes the same filter.
    const response = await listRoute(
      new Request(`http://localhost/api/materials?courseId=${f.courseA}&topic=${UNFILED_TOPIC}`),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).items.map((item: { title: string }) => item.title)).toEqual([
      'Loose notes',
    ]);

    // The upload picker is offered the folders that already exist.
    const topicsByCourse = await listTopicsForCourses(f.student, [f.courseA, f.courseB]);
    expect(topicsByCourse[f.courseA]).toContain('Keys and constraints');
    expect(topicsByCourse[f.courseB]).toEqual([]);
  });

  it('lets an administrator re-file a material between topic folders', async () => {
    const f = await fixture();

    // A representative uploads something with no topic, then it is approved.
    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Stray handout', topic: '' }), pdfFile()),
    );
    const materialId = (await uploaded.json()).material.id as string;

    signOut();
    await signIn('ADMIN/001', PASSWORD);
    await approveRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}/approve`, {}),
      params(materialId),
    );

    // It starts in Unfiled.
    const before = await listMaterials(f.admin, { courseId: f.courseA, topic: UNFILED_TOPIC });
    expect(before.items.map((item) => item.title)).toContain('Stray handout');

    // The administrator files it under a topic.
    const filed = await patchMaterialRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}`, { topic: 'Week 2' }, 'PATCH'),
      params(materialId),
    );
    expect(filed.status).toBe(200);
    expect((await filed.json()).material.topic).toBe('Week 2');

    // It now lives in that folder, not in Unfiled.
    const inFolder = await listMaterials(f.admin, { courseId: f.courseA, topic: 'week 2' });
    expect(inFolder.items.map((item) => item.title)).toEqual(['Stray handout']);
    const nowUnfiled = await listMaterials(f.admin, { courseId: f.courseA, topic: UNFILED_TOPIC });
    expect(nowUnfiled.items).toHaveLength(0);

    // Re-filing back to nothing returns it to Unfiled.
    await patchMaterialRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}`, { topic: null }, 'PATCH'),
      params(materialId),
    );
    const backToUnfiled = await listMaterials(f.admin, { courseId: f.courseA, topic: UNFILED_TOPIC });
    expect(backToUnfiled.items.map((item) => item.title)).toEqual(['Stray handout']);

    // A student may not re-file anything.
    signOut();
    await signIn('CSC/2021/011', PASSWORD);
    const denied = await patchMaterialRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}`, { topic: 'Hijacked' }, 'PATCH'),
      params(materialId),
    );
    expect(denied.status).toBe(403);
  });

  it('lets an administrator move a material into another course and folder', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(
        uploadFields(f.courseA, { title: 'Moving handout', topic: 'Old folder' }),
        pdfFile(),
      ),
    );
    const materialId = (await uploaded.json()).material.id as string;

    signOut();
    await signIn('ADMIN/001', PASSWORD);
    const moved = await patchMaterialRoute(
      jsonRequest(
        `http://localhost/api/materials/${materialId}`,
        {
          courseId: f.courseB,
          topic: 'New folder',
          academicYear: '2024/2025',
          semester: 1,
        },
        'PATCH',
      ),
      params(materialId),
    );
    expect(moved.status).toBe(200);
    const payload = await moved.json();
    expect(payload.material.courseId).toBe(f.courseB);
    expect(payload.material.courseName).toBe('Linear Algebra');
    expect(payload.material.topic).toBe('New folder');
    // The destination course's term wins over anything sent by the client.
    expect(payload.material.semester).toBe(2);

    const inDestination = await listMaterials(f.admin, {
      courseId: f.courseB,
      topic: 'New folder',
    });
    expect(inDestination.items.map((item) => item.title)).toContain('Moving handout');

    const inSource = await listMaterials(f.admin, { courseId: f.courseA });
    expect(inSource.items.map((item) => item.title)).not.toContain('Moving handout');
  });

  it('refuses to let a representative move a material into another course', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Rep handout' }), pdfFile()),
    );
    const materialId = (await uploaded.json()).material.id as string;

    const moved = await patchMaterialRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}`, { courseId: f.courseB }, 'PATCH'),
      params(materialId),
    );
    expect(moved.status).toBe(403);
  });

  it('keeps an approved slide visible when a representative only re-files it', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Own slides', topic: 'Draft topic' }), pdfFile()),
    );
    const materialId = (await uploaded.json()).material.id as string;

    signOut();
    await signIn('ADMIN/001', PASSWORD);
    await approveRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}/approve`, {}),
      params(materialId),
    );

    // The owning representative moves it to another folder — it stays approved.
    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const refiled = await patchMaterialRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}`, { topic: 'Final topic' }, 'PATCH'),
      params(materialId),
    );
    expect(refiled.status).toBe(200);
    expect((await refiled.json()).material.status).toBe('approved');

    // A full edit form submits every field. Unchanged values must not count as
    // a content change, or simply saving the folder would hide the slide.
    const unchanged = await patchMaterialRoute(
      jsonRequest(
        `http://localhost/api/materials/${materialId}`,
        {
          title: 'Own slides',
          topic: 'Final topic',
          description: null,
          lecturerName: null,
          academicYear: '2024/2025',
          semester: 1,
        },
        'PATCH',
      ),
      params(materialId),
    );
    expect(unchanged.status).toBe(200);
    expect((await unchanged.json()).material.status).toBe('approved');

    // But changing the content does send it back for review.
    const edited = await patchMaterialRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}`, { title: 'Own slides v2' }, 'PATCH'),
      params(materialId),
    );
    expect(edited.status).toBe(200);
    expect((await edited.json()).material.status).toBe('pending');

    // A representative may not re-file somebody else's material. The admin
    // approves their own upload first, so the representative can see it and the
    // refusal is the ownership check, not a visibility one.
    signOut();
    await signIn('ADMIN/001', PASSWORD);
    const foreignUpload = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Admin slides' }), pdfFile()),
    );
    const foreignId = (await foreignUpload.json()).material.id as string;
    await approveRoute(
      jsonRequest(`http://localhost/api/materials/${foreignId}/approve`, {}),
      params(foreignId),
    );

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const notMine = await patchMaterialRoute(
      jsonRequest(`http://localhost/api/materials/${foreignId}`, { topic: 'Hijacked' }, 'PATCH'),
      params(foreignId),
    );
    expect(notMine.status).toBe(403);
  });

  it('lets a student read a presentation online without downloading it', async () => {
    const f = await fixture();

    // A representative uploads a deck; it starts pending.
    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Week 1 deck' }), pptxFile()),
    );
    expect(uploaded.status).toBe(201);
    const materialId = (await uploaded.json()).material.id as string;

    // A student cannot read it before approval.
    signOut();
    await signIn('CSC/2021/011', PASSWORD);
    const hidden = await slidesRoute(
      new Request(`http://localhost/api/materials/${materialId}/slides`),
      params(materialId),
    );
    expect(hidden.status).toBe(404);

    signOut();
    await signIn('ADMIN/001', PASSWORD);
    await approveRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}/approve`, {}),
      params(materialId),
    );

    // Now the student can read the text and pictures in the page.
    signOut();
    await signIn('CSC/2021/011', PASSWORD);
    const response = await slidesRoute(
      new Request(`http://localhost/api/materials/${materialId}/slides`),
      params(materialId),
    );
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      kind: string;
      slides: { number: number; title: string; paragraphs: string[]; images: string[] }[];
    };
    expect(body.kind).toBe('slides');
    expect(body.slides.map((slide) => slide.number)).toEqual([1, 2, 10]);
    expect(body.slides[0].title).toBe('Week 1 & welcome');
    expect(body.slides[0].paragraphs).toEqual(['First point', 'Second point']);

    // A picture on a slide is served from the archive itself.
    const picture = await slideMediaRoute(
      new Request(
        `http://localhost/api/materials/${materialId}/slide-media?name=${encodeURIComponent('ppt/media/image1.png')}`,
      ),
      params(materialId),
    );
    expect(picture.status).toBe(200);
    expect(picture.headers.get('content-type')).toBe('image/png');

    // Anything that is not an embedded picture is refused.
    const xml = await slideMediaRoute(
      new Request(
        `http://localhost/api/materials/${materialId}/slide-media?name=${encodeURIComponent('ppt/slides/slide1.xml')}`,
      ),
      params(materialId),
    );
    expect(xml.status).toBe(404);

    // Reading counts as a view, never as a download.
    const counts = await withOwner(async (tx) => {
      const views = await tx.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM public.material_views WHERE material_id = $1',
        [materialId],
      );
      const downloads = await tx.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM public.download_events WHERE material_id = $1',
        [materialId],
      );
      return { views: Number(views.rows[0].count), downloads: Number(downloads.rows[0].count) };
    });
    expect(counts.views).toBeGreaterThan(0);
    expect(counts.downloads).toBe(0);
  });

  it('shows a reader for PDFs and refuses to unpack the legacy formats', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/010', PASSWORD);
    const uploaded = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Lecture notes' }), pdfFile()),
    );
    const materialId = (await uploaded.json()).material.id as string;

    // A legacy binary .ppt cannot be unpacked and must fall back to a download.
    const legacy = await uploadRoute(
      uploadRequest(
        uploadFields(f.courseA, { title: 'Old deck' }),
        new File(
          [new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0])],
          'old-deck.ppt',
          { type: 'application/vnd.ms-powerpoint' },
        ),
      ),
    );
    expect(legacy.status).toBe(201);
    const legacyId = (await legacy.json()).material.id as string;

    signOut();
    await signIn('ADMIN/001', PASSWORD);
    await approveRoute(
      jsonRequest(`http://localhost/api/materials/${materialId}/approve`, {}),
      params(materialId),
    );
    await approveRoute(
      jsonRequest(`http://localhost/api/materials/${legacyId}/approve`, {}),
      params(legacyId),
    );

    signOut();
    await signIn('CSC/2021/011', PASSWORD);
    const response = await slidesRoute(
      new Request(`http://localhost/api/materials/${materialId}/slides`),
      params(materialId),
    );
    expect(response.status).toBe(200);
    // The browser renders the PDF itself; no extraction is involved.
    expect((await response.json()).kind).toBe('pdf');

    const unsupported = await slidesRoute(
      new Request(`http://localhost/api/materials/${legacyId}/slides`),
      params(legacyId),
    );
    expect(unsupported.status).toBe(200);
    expect((await unsupported.json()).kind).toBe('unsupported');
  });

  /* ---------------------------------------------------------------------- */
  /* Requests                                                                */
  /* ---------------------------------------------------------------------- */

  it('lets students request missing material without gaining upload rights', async () => {
    const f = await fixture();

    signOut();
    await signIn('CSC/2021/011', PASSWORD);

    const response = await requestsRoute(
      jsonRequest('http://localhost/api/requests', {
        kind: 'missing_material',
        title: 'Week 5 slides on normalisation are missing',
        courseId: f.courseA,
        academicYear: '2024/2025',
        semester: 1,
      }),
    );

    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.request.status).toBe('open');
    expect(payload.request.requesterId).toBe(f.studentId);

    // A request is not an upload.
    const materials = await withOwner(async (tx) => {
      const result = await tx.query<{ count: string }>('SELECT count(*)::text FROM public.materials');
      return Number(result.rows[0].count);
    });
    expect(materials).toBe(0);

    // And it did not change the student's role.
    const role = await withOwner(async (tx) => {
      const result = await tx.query<{ role: string }>(
        'SELECT role FROM public.profiles WHERE id = $1',
        [f.studentId],
      );
      return result.rows[0].role;
    });
    expect(role).toBe('student');

    // Uploading is still refused.
    const upload = await uploadRoute(
      uploadRequest(uploadFields(f.courseA, { title: 'Still not allowed' }), pdfFile()),
    );
    expect(upload.status).toBe(403);
  });

  /* ---------------------------------------------------------------------- */
  /* Appointment                                                             */
  /* ---------------------------------------------------------------------- */

  it('appoints a representative through the admin API', async () => {
    const f = await fixture();
    const studentAccount = await createAccount({
      indexNumber: 'CSC/2021/012',
      password: PASSWORD,
      role: 'student',
    });

    signOut();
    await signIn('ADMIN/001', PASSWORD);

    const response = await repsRoute(
      jsonRequest('http://localhost/api/admin/representatives', {
        profileId: studentAccount.id,
        courseIds: [f.courseB],
      }),
    );
    expect(response.status).toBe(201);

    const list = await repsListRoute();
    const payload = await list.json();
    const assignment = payload.representatives.find(
      (row: { profileId: string; courseId: string }) =>
        row.profileId === studentAccount.id && row.courseId === f.courseB,
    );
    expect(assignment).toBeTruthy();

    const role = await withOwner(async (tx) => {
      const result = await tx.query<{ role: string }>(
        'SELECT role FROM public.profiles WHERE id = $1',
        [studentAccount.id],
      );
      return result.rows[0].role;
    });
    expect(role).toBe('course_rep');
  });
});
