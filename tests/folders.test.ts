/**
 * Folders and bulk file management.
 *
 * A folder is the `materials.topic` path, so these tests exercise the real
 * tables, the real row-level security policies and the real storage driver.
 * They cover the operations behind the three-dot menu: the derived tree and
 * counts, rename, details, move/copy contents and delete, plus the shared bulk
 * file operations and the permission boundary that keeps them administrator
 * only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  registerTestStudent,
  samplePdf,
  signIn,
  signOut,
} from './helpers';
import { withOwner } from '@/server/db/client';
import { getStorage } from '@/server/storage';
import {
  copyFolderContents,
  deleteFolder,
  listFolderTree,
  moveFolderContents,
  renameFolder,
  updateFolderDetails,
} from '@/server/services/folders';
import {
  copyMaterials,
  deleteMaterials,
  listMaterials,
  moveMaterials,
} from '@/server/services/materials';
import { UNFILED_TOPIC } from '@/server/services/materials';
import {
  ancestorsOf,
  folderKey,
  folderName,
  joinPath,
  normaliseFolderPath,
  parentPath,
  relativePath,
  splitPath,
} from '@/server/folders/path';
import { GET as foldersGet, PATCH as foldersPatch } from '@/app/api/folders/route';
import { POST as bulkRoute } from '@/app/api/materials/bulk/route';
import type { Actor } from '@/lib/types';

const PASSWORD = 'password123';

interface MaterialFixture {
  courseId: string;
  uploaderId: string;
  title: string;
  topic?: string | null;
  status?: 'pending' | 'approved' | 'rejected';
}

interface InsertedMaterial {
  id: string;
  storagePath: string;
}

async function insertMaterial(fixture: MaterialFixture): Promise<InsertedMaterial> {
  const storagePath = `materials/${crypto.randomUUID()}.pdf`;
  const id = await withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.materials
         (title, topic, course_id, academic_year, semester, storage_path,
          original_filename, file_type, file_size, uploaded_by, status)
       VALUES ($1, $2, $3, '2024/2025', 1, $4, $5, 'pdf', 1024, $6, $7)
       RETURNING id`,
      [
        fixture.title,
        fixture.topic ?? null,
        fixture.courseId,
        storagePath,
        `${fixture.title.toLowerCase().replace(/\s+/g, '-')}.pdf`,
        fixture.uploaderId,
        fixture.status ?? 'approved',
      ],
    );
    return result.rows[0].id;
  });
  return { id, storagePath };
}

async function storeObject(storagePath: string): Promise<void> {
  await getStorage().put(storagePath, samplePdf(), 'application/pdf');
}

function jsonRequest(url: string, body: unknown, method = 'POST'): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

let admin: Actor;
let adminId: string;
let courseId: string;

describe('folder paths', () => {
  it('normalises separators, whitespace and empty segments', () => {
    expect(normaliseFolderPath('  Week 1 / Lectures  ')).toBe('Week 1/Lectures');
    expect(normaliseFolderPath('Week 1\\\\Lectures')).toBe('Week 1/Lectures');
    expect(normaliseFolderPath('   ')).toBeNull();
    expect(normaliseFolderPath(null)).toBeNull();
  });

  it('rejects traversal and control characters', () => {
    expect(() => normaliseFolderPath('Week 1/../Secrets')).toThrow();
    expect(() => normaliseFolderPath('Week\u0001')).toThrow();
  });

  it('splits, joins and compares paths case-insensitively', () => {
    expect(splitPath('Week 1/Lectures')).toEqual(['Week 1', 'Lectures']);
    expect(folderName('Week 1/Lectures')).toBe('Lectures');
    expect(parentPath('Week 1/Lectures')).toBe('Week 1');
    expect(parentPath('Week 1')).toBeNull();
    expect(ancestorsOf('A/B/C')).toEqual(['A', 'A/B']);
    expect(joinPath('Week 1', 'Lectures')).toBe('Week 1/Lectures');
    expect(joinPath(null, 'Lectures')).toBe('Lectures');
    expect(joinPath('Week 1', null)).toBe('Week 1');
    expect(folderKey(' Week 1 ')).toBe('week 1');
    expect(relativePath('Week 1/Lectures/Slides', 'Week 1')).toBe('Lectures/Slides');
    expect(relativePath('Week 1', 'Week 1')).toBe('');
  });
});

describe('folders', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    signOut();

    const created = await createAccount({
      indexNumber: 'ADMIN/100',
      password: PASSWORD,
      role: 'admin',
    });
    adminId = created.id;
    admin = await signIn('ADMIN/100', PASSWORD);
    courseId = await createCourse({ courseName: 'Database Systems', courseCode: 'CSC401' });
  });

  afterAll(async () => {
    signOut();
  });

  it('builds a nested tree with direct and rolled-up counts', async () => {
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Intro A', topic: 'Week 1' });
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Intro B', topic: 'Week 1' });
    await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Lecture 1',
      topic: 'Week 1/Lectures',
    });
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Normalisation', topic: 'week 2' });
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Loose file', topic: null });

    const tree = await listFolderTree(admin, courseId);

    expect(tree.unfiledCount).toBe(1);
    expect(tree.paths).toHaveLength(3);

    const week1 = tree.folders.find((folder) => folder.path === 'Week 1');
    expect(week1).toMatchObject({
      name: 'Week 1',
      fileCount: 2,
      totalFileCount: 3,
      subfolderCount: 1,
      parentPath: null,
    });

    const lectures = tree.folders.find((folder) => folder.path === 'Week 1/Lectures');
    expect(lectures).toMatchObject({
      name: 'Lectures',
      fileCount: 1,
      totalFileCount: 1,
      subfolderCount: 0,
      parentPath: 'Week 1',
    });

    const week2 = tree.folders.find((folder) => folder.path === 'week 2');
    expect(week2).toMatchObject({ fileCount: 1, totalFileCount: 1, subfolderCount: 0 });
  });

  it('only shows students folders containing material they may see', async () => {
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Public notes', topic: 'Visible' });
    await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Draft notes',
      topic: 'Hidden',
      status: 'pending',
    });

    await registerTestStudent({ indexNumber: 'CSC/2021/300', password: PASSWORD });
    const studentActor = await signIn('CSC/2021/300', PASSWORD);

    const tree = await listFolderTree(studentActor, courseId);
    expect(tree.paths).toEqual(['Visible']);
    expect(tree.unfiledCount).toBe(0);
    expect(tree.folders[0]?.fileCount).toBe(1);

    const hidden = await listMaterials(studentActor, { courseId, topic: 'Hidden' });
    expect(hidden.items).toHaveLength(0);

    const visible = await listMaterials(studentActor, { courseId, topic: 'Visible' });
    expect(visible.items.map((item) => item.title)).toEqual(['Public notes']);
  });

  it('renames a folder and carries its descendants with it', async () => {
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Intro', topic: 'Week 1' });
    await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Lecture',
      topic: 'Week 1/Lectures',
    });

    const renamed = await renameFolder(admin, courseId, 'Week 1', 'Week One');
    expect(renamed.path).toBe('Week One');

    const tree = await listFolderTree(admin, courseId);
    expect(tree.paths).toEqual(['Week One', 'Week One/Lectures']);

    const files = await listMaterials(admin, { courseId, pageSize: 50 });
    expect(files.items.map((item) => item.topic).sort()).toEqual([
      'Week One',
      'Week One/Lectures',
    ]);
  });

  it('refuses to rename a folder onto a sibling with the same name', async () => {
    await insertMaterial({ courseId, uploaderId: adminId, title: 'A', topic: 'Week 1' });
    await insertMaterial({ courseId, uploaderId: adminId, title: 'B', topic: 'Week 2' });

    await expect(renameFolder(admin, courseId, 'Week 1', 'Week 2')).rejects.toThrow(
      /already exists/i,
    );
  });

  it('saves a folder description without disturbing its files', async () => {
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Intro', topic: 'Week 1' });

    const updated = await updateFolderDetails(admin, courseId, 'Week 1', {
      description: '  First week of lectures.  ',
    });
    expect(updated).toMatchObject({
      path: 'Week 1',
      fileCount: 1,
      description: 'First week of lectures.',
    });

    const tree = await listFolderTree(admin, courseId);
    expect(tree.folders[0]?.description).toBe('First week of lectures.');

    const cleared = await updateFolderDetails(admin, courseId, 'Week 1', { description: '' });
    expect(cleared.description).toBeNull();
  });

  it('renames through edit details when the name changes', async () => {
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Intro', topic: 'Week 1' });

    const updated = await updateFolderDetails(admin, courseId, 'Week 1', {
      name: 'Week One',
      description: 'Renamed and described.',
    });

    expect(updated.path).toBe('Week One');
    expect(updated.description).toBe('Renamed and described.');
    const tree = await listFolderTree(admin, courseId);
    expect(tree.paths).toEqual(['Week One']);
  });

  it('moves a folder and all of its files into another folder', async () => {
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Intro', topic: 'Week 1' });
    await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Lecture',
      topic: 'Week 1/Lectures',
    });
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Archive', topic: 'Archive' });

    const result = await moveFolderContents(admin, courseId, 'Week 1', 'Archive');
    expect(result.files).toBe(2);

    const tree = await listFolderTree(admin, courseId);
    expect(tree.paths).toEqual(['Archive', 'Archive/Lectures']);
    expect(tree.folders.find((folder) => folder.path === 'Archive')?.fileCount).toBe(2);

    const files = await listMaterials(admin, { courseId, pageSize: 50 });
    expect(files.items.map((item) => item.topic).sort()).toEqual([
      'Archive',
      'Archive',
      'Archive/Lectures',
    ]);
  });

  it('will not move a folder into itself or a descendant', async () => {
    await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Lecture',
      topic: 'Week 1/Lectures',
    });

    await expect(
      moveFolderContents(admin, courseId, 'Week 1', 'Week 1/Archive'),
    ).rejects.toThrow(/into itself/i);
    await expect(copyFolderContents(admin, courseId, 'Week 1', 'Week 1')).rejects.toThrow(
      /into itself/i,
    );
  });

  it('copies folder contents into a new folder, keeping the originals', async () => {
    const source = await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Lecture 1',
      topic: 'Week 1',
    });
    await storeObject(source.storagePath);

    const result = await copyFolderContents(admin, courseId, 'Week 1', 'Week 1 backup');
    expect(result.files).toBe(1);

    const tree = await listFolderTree(admin, courseId);
    expect(tree.paths).toEqual(['Week 1', 'Week 1 backup']);
    expect(tree.folders.find((folder) => folder.path === 'Week 1')?.fileCount).toBe(1);
    expect(tree.folders.find((folder) => folder.path === 'Week 1 backup')?.fileCount).toBe(1);

    const copies = await listMaterials(admin, { courseId, topic: 'Week 1 backup' });
    expect(copies.items).toHaveLength(1);
    expect(copies.items[0]).toMatchObject({
      title: 'Lecture 1 (copy)',
      status: 'pending',
      uploadedBy: adminId,
    });
    expect(copies.items[0]?.storagePath).not.toBe(source.storagePath);
    expect(await getStorage().exists(copies.items[0]!.storagePath)).toBe(true);

    // The original is untouched.
    const originals = await listMaterials(admin, { courseId, topic: 'Week 1' });
    expect(originals.items).toHaveLength(1);
    expect(originals.items[0]?.status).toBe('approved');
  });

  it('deletes a folder but keeps its files by lifting them', async () => {
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Intro', topic: 'Week 1' });
    await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Lecture',
      topic: 'Week 1/Lectures',
    });
    await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Deeper',
      topic: 'Week 1/Lectures/Slides',
    });

    const result = await deleteFolder(admin, courseId, 'Week 1', 'unfile');
    expect(result).toEqual({ files: 3, strategy: 'unfile' });

    const tree = await listFolderTree(admin, courseId);
    expect(tree.paths).toEqual(['Lectures', 'Lectures/Slides']);
    expect(tree.unfiledCount).toBe(1);

    const loose = await listMaterials(admin, { courseId, topic: UNFILED_TOPIC });
    expect(loose.items.map((item) => item.title)).toEqual(['Intro']);

    const lifted = await listMaterials(admin, { courseId, topic: 'Lectures' });
    expect(lifted.items.map((item) => item.title)).toEqual(['Lecture']);
  });

  it('deletes a folder and its files, removing stored objects', async () => {
    const kept = await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Keep me',
      topic: 'Another folder',
    });
    const doomed = await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Remove me',
      topic: 'Week 1',
    });
    const nested = await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Remove me too',
      topic: 'Week 1/Lectures',
    });
    await storeObject(kept.storagePath);
    await storeObject(doomed.storagePath);
    await storeObject(nested.storagePath);

    const result = await deleteFolder(admin, courseId, 'Week 1', 'delete');
    expect(result).toEqual({ files: 2, strategy: 'delete' });

    const tree = await listFolderTree(admin, courseId);
    expect(tree.paths).toEqual(['Another folder']);

    expect(await getStorage().exists(doomed.storagePath)).toBe(false);
    expect(await getStorage().exists(nested.storagePath)).toBe(false);
    expect(await getStorage().exists(kept.storagePath)).toBe(true);
  });

  it('moves and copies files as a bulk administrator action', async () => {
    const first = await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'First',
      topic: 'Inbox',
    });
    const second = await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Second',
      topic: 'Inbox',
    });
    await storeObject(first.storagePath);
    await storeObject(second.storagePath);

    const moved = await moveMaterials(admin, [first.id, second.id], 'Filed');
    expect(moved.moved).toBe(2);

    const filed = await listMaterials(admin, { courseId, topic: 'Filed' });
    expect(filed.items.map((item) => item.title).sort()).toEqual(['First', 'Second']);

    // Moving never changes the review state.
    expect(filed.items.every((item) => item.status === 'approved')).toBe(true);

    const copies = await copyMaterials(admin, [first.id], 'Filed/Copies');
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({
      title: 'First (copy)',
      topic: 'Filed/Copies',
      status: 'pending',
    });
    expect(await getStorage().exists(copies[0]!.storagePath)).toBe(true);

    const deleted = await deleteMaterials(admin, [second.id]);
    expect(deleted.deleted).toBe(1);
    expect(await getStorage().exists(second.storagePath)).toBe(false);
  });

  it('makes a fresh title for every copy', async () => {
    const source = await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Handout',
      topic: 'Week 1',
    });
    await storeObject(source.storagePath);

    const one = await copyMaterials(admin, [source.id], 'Week 1');
    const two = await copyMaterials(admin, [source.id], 'Week 1');

    expect(one[0]?.title).toBe('Handout (copy)');
    expect(two[0]?.title).toBe('Handout (copy 2)');
  });

  it('rejects folder management from students and representatives', async () => {
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Intro', topic: 'Week 1' });

    const rep = await createAccount({
      indexNumber: 'REP/200',
      password: PASSWORD,
      role: 'course_rep',
    });
    await withOwner(async (tx) => {
      await tx.query(
        `INSERT INTO public.course_representatives (profile_id, course_id) VALUES ($1, $2)`,
        [rep.id, courseId],
      );
    });
    const repActor = await signIn('REP/200', PASSWORD);

    await registerTestStudent({ indexNumber: 'CSC/2021/400', password: PASSWORD });
    const studentActor = await signIn('CSC/2021/400', PASSWORD);

    for (const actor of [repActor, studentActor]) {
      await expect(renameFolder(actor, courseId, 'Week 1', 'Hijacked')).rejects.toThrow(
        /administrator/i,
      );
      await expect(
        updateFolderDetails(actor, courseId, 'Week 1', { description: 'Nope' }),
      ).rejects.toThrow(/administrator/i);
      await expect(deleteFolder(actor, courseId, 'Week 1', 'unfile')).rejects.toThrow(
        /administrator/i,
      );
      await expect(moveFolderContents(actor, courseId, 'Week 1', null)).rejects.toThrow(
        /administrator/i,
      );
      await expect(copyFolderContents(actor, courseId, 'Week 1', null)).rejects.toThrow(
        /administrator/i,
      );
    }

    // A representative keeps the ability to re-file their own upload, but not
    // to use the bulk administrator tools.
    const own = await insertMaterial({
      courseId,
      uploaderId: rep.id,
      title: 'Rep notes',
      topic: 'Week 1',
      status: 'pending',
    });
    await expect(moveMaterials(repActor, [own.id], 'Week 2')).rejects.toThrow(/administrator/i);
  });

  it('serves the folder tree and updates through the route handlers', async () => {
    await insertMaterial({ courseId, uploaderId: adminId, title: 'Intro', topic: 'Week 1' });

    const list = await foldersGet(
      new Request(`http://localhost/api/folders?courseId=${courseId}`),
    );
    expect(list.status).toBe(200);
    const payload = await list.json();
    expect(payload.ok).toBe(true);
    expect(payload.paths).toEqual(['Week 1']);

    const patched = await foldersPatch(
      jsonRequest('http://localhost/api/folders', {
        courseId,
        path: 'Week 1',
        name: 'Week One',
        description: 'First week.',
      }, 'PATCH'),
    );
    expect(patched.status).toBe(200);
    const updated = await patched.json();
    expect(updated.folder).toMatchObject({ path: 'Week One', description: 'First week.' });

    const renamedList = await foldersGet(
      new Request(`http://localhost/api/folders?courseId=${courseId}`),
    );
    expect((await renamedList.json()).paths).toEqual(['Week One']);
  });

  it('applies bulk file actions through the route handler', async () => {
    const material = await insertMaterial({
      courseId,
      uploaderId: adminId,
      title: 'Intro',
      topic: 'Week 1',
    });
    await storeObject(material.storagePath);

    const moved = await bulkRoute(
      jsonRequest('http://localhost/api/materials/bulk', {
        action: 'move',
        materialIds: [material.id],
        topic: 'Week 2',
      }),
    );
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({ ok: true, moved: 1 });

    const copied = await bulkRoute(
      jsonRequest('http://localhost/api/materials/bulk', {
        action: 'copy',
        materialIds: [material.id],
        topic: 'Week 3',
      }),
    );
    expect(copied.status).toBe(201);
    expect(await copied.json()).toMatchObject({ ok: true, copied: 1 });

    const deleted = await bulkRoute(
      jsonRequest('http://localhost/api/materials/bulk', {
        action: 'delete',
        materialIds: [material.id],
      }),
    );
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toMatchObject({ ok: true, deleted: 1 });
  });
});
