/**
 * In-app notification and PWA integration tests.
 *
 * The notification rows are written by database triggers, so these tests
 * exercise the real triggers and the real row-level security policies rather
 * than mocking the service.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  registerTestStudent,
  signIn,
  signOut,
} from './helpers';
import { withActor, withOwner } from '@/server/db/client';
import manifest from '@/app/manifest';
import {
  countUnreadNotifications,
  deleteNotification,
  listNotifications,
  markAllNotificationsRead,
  setNotificationRead,
} from '@/server/services/notifications';

const PASSWORD = 'password123';

async function insertMaterial(options: {
  uploaderId: string;
  courseId: string;
  title?: string;
  status?: 'pending' | 'approved' | 'rejected';
}): Promise<string> {
  return withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.materials
         (title, course_id, academic_year, semester, storage_path,
          original_filename, file_type, file_size, uploaded_by, status)
       VALUES ($1, $2, '2024/2025', 1, $3, 'notes.pdf', 'application/pdf', 1024, $4, $5)
       RETURNING id`,
      [
        options.title ?? 'Lecture notes',
        options.courseId,
        `materials/${randomUUID()}.pdf`,
        options.uploaderId,
        options.status ?? 'pending',
      ],
    );
    return result.rows[0].id;
  });
}

async function insertNotification(
  recipientId: string,
  options: { title?: string; kind?: string } = {},
): Promise<string> {
  return withOwner(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO public.notifications (recipient_id, kind, title, body, href)
       VALUES ($1, $2, $3, 'Body', '/materials') RETURNING id`,
      [recipientId, options.kind ?? 'material_new', options.title ?? 'A notice'],
    );
    return result.rows[0].id;
  });
}

describe('In-app notifications', () => {
  beforeAll(async () => {
    await createTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    await signOut();
  });

  it('notifies the uploader on approval and the rest of the class on publication', async () => {
    const admin = await createAccount({
      indexNumber: 'ADMIN/NOTIFY',
      password: PASSWORD,
      displayName: 'Notification Admin',
      role: 'admin',
    });
    const uploader = await registerTestStudent({
      indexNumber: 'STU/N/001',
      password: PASSWORD,
      displayName: 'Uploader',
    });
    const classmate = await registerTestStudent({
      indexNumber: 'STU/N/002',
      password: PASSWORD,
      displayName: 'Classmate',
    });
    const courseId = await createCourse({ courseName: 'Notifications 101' });

    const materialId = await insertMaterial({
      uploaderId: uploader.id,
      courseId,
      title: 'Week 1 slides',
    });

    // Approving publishes the material and fires both notification paths.
    await withActor(admin.id, (tx) =>
      tx.query(
        `UPDATE public.materials
            SET status = 'approved', approved_by = $2, approved_at = now()
          WHERE id = $1`,
        [materialId, admin.id],
      ),
    );

    const uploaderActor = await signIn('STU/N/001', PASSWORD);
    const uploaderNotifications = await listNotifications(uploaderActor);
    expect(
      uploaderNotifications.items.some(
        (item) => item.kind === 'material_approved' && item.materialId === materialId,
      ),
    ).toBe(true);
    expect(
      uploaderNotifications.items.some((item) => item.kind === 'material_new'),
    ).toBe(false);

    const classmateActor = await signIn('STU/N/002', PASSWORD);
    const classmateNotifications = await listNotifications(classmateActor);
    expect(
      classmateNotifications.items.some(
        (item) => item.kind === 'material_new' && item.materialId === materialId,
      ),
    ).toBe(true);
    expect(
      classmateNotifications.items.some((item) => item.kind === 'material_approved'),
    ).toBe(false);

    const adminActor = await signIn('ADMIN/NOTIFY', PASSWORD);
    const adminNotifications = await listNotifications(adminActor);
    expect(adminNotifications.items).toHaveLength(0);
  });

  it('only shows a user their own notifications and only lets them change the read marker', async () => {
    const studentA = await registerTestStudent({
      indexNumber: 'STU/N/010',
      password: PASSWORD,
    });
    const studentB = await registerTestStudent({
      indexNumber: 'STU/N/011',
      password: PASSWORD,
    });

    const noticeA = await insertNotification(studentA.id, { title: 'For A' });
    const noticeB = await insertNotification(studentB.id, { title: 'For B' });

    const actorA = await signIn('STU/N/010', PASSWORD);

    const inbox = await listNotifications(actorA);
    expect(inbox.items.map((item) => item.id)).toEqual([noticeA]);
    expect(await countUnreadNotifications(actorA)).toBe(1);

    // Another user's notification is invisible, not merely hidden in the UI.
    await expect(setNotificationRead(actorA, noticeB, true)).rejects.toMatchObject({
      status: 404,
    });
    await expect(deleteNotification(actorA, noticeB)).rejects.toMatchObject({ status: 404 });

    const visibleRows = await withActor(studentA.id, async (tx) => {
      const result = await tx.query<{ id: string }>('SELECT id FROM public.notifications');
      return result.rows.map((row) => row.id);
    });
    expect(visibleRows).toEqual([noticeA]);

    // A forged update cannot rewrite the text of an owned row.
    await expect(
      withActor(studentA.id, (tx) =>
        tx.query('UPDATE public.notifications SET title = $2 WHERE id = $1', [
          noticeA,
          'Forged title',
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    // The read marker itself is allowed, in both directions.
    const read = await setNotificationRead(actorA, noticeA, true);
    expect(read.readAt).not.toBeNull();
    expect(await countUnreadNotifications(actorA)).toBe(0);

    const unread = await setNotificationRead(actorA, noticeA, false);
    expect(unread.readAt).toBeNull();
    expect(await countUnreadNotifications(actorA)).toBe(1);

    expect(await markAllNotificationsRead(actorA)).toBe(1);
    expect(await countUnreadNotifications(actorA)).toBe(0);
  });

  it('does not let the application role fabricate a notification for somebody else', async () => {
    const studentA = await registerTestStudent({
      indexNumber: 'STU/N/020',
      password: PASSWORD,
    });

    await expect(
      withActor(studentA.id, (tx) =>
        tx.query(
          `SELECT public.notify_user($1, 'material_new', 'Forged', 'Forged body')`,
          [studentA.id],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});

describe('Installable web app assets', () => {
  it('ships a complete manifest and the referenced service worker and icons', () => {
    const webManifest = manifest();

    expect(webManifest.start_url).toBe('/dashboard');
    expect(webManifest.display).toBe('standalone');
    expect(webManifest.icons?.some((icon) => icon.purpose === 'maskable')).toBe(true);
    expect(webManifest.icons?.length ?? 0).toBeGreaterThanOrEqual(3);

    const assets = [
      'sw.js',
      'icon-192x192.png',
      'icon-512x512.png',
      'icon-maskable-512x512.png',
    ];
    for (const asset of assets) {
      expect(existsSync(path.join(process.cwd(), 'public', asset)), asset).toBe(true);
    }
  });
});
