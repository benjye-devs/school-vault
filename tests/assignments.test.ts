/**
 * Assignment notices and their permission matrix.
 *
 * Administrators and the representative of a course may write. Students may
 * only read published notices for active courses, and there is no submission
 * endpoint at all.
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

import {
  GET as listRoute,
  POST as createRoute,
} from '@/app/api/assignments/route';
import { GET as detailRoute, PATCH as updateRoute } from '@/app/api/assignments/[id]/route';
import { PATCH as statusRoute } from '@/app/api/assignments/[id]/status/route';
import { POST as attachmentRoute } from '@/app/api/assignments/[id]/attachments/route';
import { DELETE as removeAttachmentRoute } from '@/app/api/assignments/[id]/attachments/[attachmentId]/route';
import { GET as attachmentFileRoute } from '@/app/api/assignments/[id]/attachments/[attachmentId]/file/route';

const PASSWORD = 'password123';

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

function attachmentParams(id: string, attachmentId: string) {
  return { params: Promise.resolve({ id, attachmentId }) };
}

function assignmentBody(courseId: string, overrides: Record<string, unknown> = {}) {
  return {
    courseId,
    title: 'Week 3 — Normalisation',
    instructions: 'Read chapter 4 and prepare the exercises for the tutorial.',
    dueOn: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    publish: false,
    ...overrides,
  };
}

interface Fixture {
  adminId: string;
  repId: string;
  studentId: string;
  courseA: string;
  courseB: string;
}

async function fixture(): Promise<Fixture> {
  const admin = await createAccount({
    indexNumber: 'ADMIN/401',
    password: PASSWORD,
    displayName: 'Assignments Admin',
    role: 'admin',
  });
  const rep = await registerTestStudent({
    indexNumber: 'CSC/2021/401',
    password: PASSWORD,
    displayName: 'Course Rep',
  });
  const student = await registerTestStudent({
    indexNumber: 'CSC/2021/402',
    password: PASSWORD,
    displayName: 'Ordinary Student',
  });

  const courseA = await createCourse({ courseName: 'Database Systems', courseCode: 'CSC401' });
  const courseB = await createCourse({ courseName: 'Linear Algebra', courseCode: 'MAT202' });
  await appointRepresentative(rep.id, [courseA], admin.id);

  return {
    adminId: admin.id,
    repId: rep.id,
    studentId: student.id,
    courseA,
    courseB,
  };
}

async function createAsAdmin(courseId: string, publish = false): Promise<string> {
  signOut();
  await signIn('ADMIN/401', PASSWORD);
  const response = await createRoute(
    jsonRequest('http://localhost/api/assignments', assignmentBody(courseId, { publish })),
  );
  expect(response.status).toBe(201);
  const payload = await response.json();
  expect(payload.assignment.creatorRole).toBe('admin');
  expect(payload.assignment.creatorName).toBeUndefined();
  return payload.assignment.id;
}

describe('assignments', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();
  });

  it('hides a draft from students until it is published', async () => {
    const { courseA } = await fixture();
    const id = await createAsAdmin(courseA, false);

    signOut();
    await signIn('CSC/2021/402', PASSWORD);

    const list = await listRoute(new Request('http://localhost/api/assignments'));
    const body = await list.json();
    expect(body.total).toBe(0);

    const detail = await detailRoute(
      new Request(`http://localhost/api/assignments/${id}`),
      params(id),
    );
    expect(detail.status).toBe(404);

    signOut();
    await signIn('ADMIN/401', PASSWORD);
    const published = await statusRoute(
      jsonRequest(
        `http://localhost/api/assignments/${id}/status`,
        { status: 'published' },
        'PATCH',
      ),
      params(id),
    );
    expect(published.status).toBe(200);

    signOut();
    await signIn('CSC/2021/402', PASSWORD);
    const after = await listRoute(new Request('http://localhost/api/assignments?deadline=upcoming'));
    const afterBody = await after.json();
    expect(afterBody.total).toBe(1);
    expect(afterBody.items[0].title).toBe('Week 3 — Normalisation');

    const visible = await detailRoute(
      new Request(`http://localhost/api/assignments/${id}`),
      params(id),
    );
    expect(visible.status).toBe(200);
  });

  it('lets a representative write for their course only', async () => {
    const { courseA, courseB } = await fixture();

    signOut();
    await signIn('CSC/2021/401', PASSWORD);

    const own = await createRoute(
      jsonRequest('http://localhost/api/assignments', assignmentBody(courseA)),
    );
    expect(own.status).toBe(201);
    const ownBody = await own.json();
    expect(ownBody.assignment.status).toBe('draft');
    expect(ownBody.assignment.creatorRole).toBe('course_rep');
    expect(ownBody.assignment.creatorName).toBeUndefined();

    const other = await createRoute(
      jsonRequest('http://localhost/api/assignments', assignmentBody(courseB)),
    );
    expect(other.status).toBe(403);
  });

  it('refuses every write from a student', async () => {
    const { courseA } = await fixture();
    const id = await createAsAdmin(courseA, true);

    signOut();
    await signIn('CSC/2021/402', PASSWORD);

    const create = await createRoute(
      jsonRequest('http://localhost/api/assignments', assignmentBody(courseA)),
    );
    expect(create.status).toBe(403);

    const update = await updateRoute(
      jsonRequest(
        `http://localhost/api/assignments/${id}`,
        { title: 'Hijacked' },
        'PATCH',
      ),
      params(id),
    );
    expect(update.status).toBe(403);

    const status = await statusRoute(
      jsonRequest(
        `http://localhost/api/assignments/${id}/status`,
        { status: 'archived' },
        'PATCH',
      ),
      params(id),
    );
    expect(status.status).toBe(403);

    const upload = await attachmentRoute(
      new Request(`http://localhost/api/assignments/${id}/attachments`, {
        method: 'POST',
        body: (() => {
          const form = new FormData();
          form.set('file', pdfFile());
          return form;
        })(),
      }),
      params(id),
    );
    expect(upload.status).toBe(403);
  });

  it('serves attachments read-only to students and blocks their uploads', async () => {
    const { courseA } = await fixture();
    const id = await createAsAdmin(courseA, true);

    const form = new FormData();
    form.set('file', pdfFile('reading-list.pdf'));
    const uploaded = await attachmentRoute(
      new Request(`http://localhost/api/assignments/${id}/attachments`, {
        method: 'POST',
        body: form,
      }),
      params(id),
    );
    expect(uploaded.status).toBe(201);
    const attachment = (await uploaded.json()).attachment;
    expect(attachment.originalFilename).toBe('reading-list.pdf');

    signOut();
    await signIn('CSC/2021/402', PASSWORD);

    const file = await attachmentFileRoute(
      new Request(
        `http://localhost/api/assignments/${id}/attachments/${attachment.id}/file?disposition=attachment`,
      ),
      attachmentParams(id, attachment.id),
    );
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('application/pdf');

    const remove = await removeAttachmentRoute(
      new Request(
        `http://localhost/api/assignments/${id}/attachments/${attachment.id}`,
        { method: 'DELETE' },
      ),
      attachmentParams(id, attachment.id),
    );
    expect(remove.status).toBe(403);
  });

  it('filters by deadline and hides unpublished work again', async () => {
    const { courseA } = await fixture();
    const upcoming = await createAsAdmin(courseA, true);
    const past = await createAsAdmin(courseA, true);

    signOut();
    await signIn('ADMIN/401', PASSWORD);
    const moved = await updateRoute(
      jsonRequest(
        `http://localhost/api/assignments/${past}`,
        { dueOn: '2020-01-01', assignedOn: '2020-01-01' },
        'PATCH',
      ),
      params(past),
    );
    expect(moved.status).toBe(200);

    signOut();
    await signIn('CSC/2021/402', PASSWORD);

    const upcomingList = await listRoute(
      new Request('http://localhost/api/assignments?deadline=upcoming'),
    );
    const upcomingBody = await upcomingList.json();
    expect(upcomingBody.items.map((item: { id: string }) => item.id)).toEqual([upcoming]);

    const pastList = await listRoute(new Request('http://localhost/api/assignments?deadline=past'));
    const pastBody = await pastList.json();
    expect(pastBody.items.map((item: { id: string }) => item.id)).toEqual([past]);

    signOut();
    await signIn('ADMIN/401', PASSWORD);
    await statusRoute(
      jsonRequest(
        `http://localhost/api/assignments/${upcoming}/status`,
        { status: 'archived' },
        'PATCH',
      ),
      params(upcoming),
    );

    signOut();
    await signIn('CSC/2021/402', PASSWORD);
    const hidden = await detailRoute(
      new Request(`http://localhost/api/assignments/${upcoming}`),
      params(upcoming),
    );
    expect(hidden.status).toBe(404);
  });

  it('restores an archived assignment to draft before publishing it again', async () => {
    const { courseA } = await fixture();
    const id = await createAsAdmin(courseA, true);

    signOut();
    await signIn('ADMIN/401', PASSWORD);

    const archived = await statusRoute(
      jsonRequest(`http://localhost/api/assignments/${id}/status`, { status: 'archived' }, 'PATCH'),
      params(id),
    );
    expect(archived.status).toBe(200);
    expect((await archived.json()).assignment.status).toBe('archived');

    // An archived notice cannot jump straight back to published.
    const jump = await statusRoute(
      jsonRequest(`http://localhost/api/assignments/${id}/status`, { status: 'published' }, 'PATCH'),
      params(id),
    );
    expect(jump.status).toBe(400);

    const restored = await statusRoute(
      jsonRequest(`http://localhost/api/assignments/${id}/status`, { status: 'draft' }, 'PATCH'),
      params(id),
    );
    expect(restored.status).toBe(200);
    expect((await restored.json()).assignment.status).toBe('draft');

    const republished = await statusRoute(
      jsonRequest(`http://localhost/api/assignments/${id}/status`, { status: 'published' }, 'PATCH'),
      params(id),
    );
    expect(republished.status).toBe(200);
    expect((await republished.json()).assignment.status).toBe('published');
  });

  it('is reachable from the sidebar for every role', () => {
    for (const role of ['student', 'course_rep', 'admin'] as const) {
      const hrefs = ROLE_NAV[role].flatMap((section) => section.items.map((item) => item.href));
      expect(hrefs).toContain('/assignments');
    }
    const repHrefs = ROLE_NAV.course_rep.flatMap((section) =>
      section.items.map((item) => item.href),
    );
    expect(repHrefs).toContain('/assignments/manage');
  });
});
