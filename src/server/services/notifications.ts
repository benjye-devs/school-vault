/**
 * In-app notifications.
 *
 * Rows are created by database triggers and belong to exactly one recipient.
 * This service only ever reads or mutates the signed-in user's own rows; the
 * row-level security policies enforce the same rule as a backstop.
 *
 * The table is optional at runtime so an application deploy that lands before
 * its migration degrades to an empty inbox rather than a broken page.
 */
import type { Actor, AppNotification, NotificationKind, Paged } from '@/lib/types';
import { withActor, type Db } from '@/server/db/client';
import { toIso, toIsoOrNull, toNumber } from '@/server/db/values';
import { notFound } from '@/server/errors';

interface NotificationRow {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string | null;
  actor_id: string | null;
  course_id: string | null;
  material_id: string | null;
  assignment_id: string | null;
  timetable_id: string | null;
  question_id: string | null;
  request_id: string | null;
  read_at: unknown;
  created_at: unknown;
}

const SELECT_NOTIFICATION = `
  SELECT n.id, n.kind, n.title, n.body, n.href, n.actor_id, n.course_id,
         n.material_id, n.assignment_id, n.timetable_id, n.question_id,
         n.request_id, n.read_at, n.created_at
    FROM public.notifications n
`;

function mapNotification(row: NotificationRow): AppNotification {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    href: row.href,
    actorId: row.actor_id,
    courseId: row.course_id,
    materialId: row.material_id,
    assignmentId: row.assignment_id,
    timetableId: row.timetable_id,
    questionId: row.question_id,
    requestId: row.request_id,
    readAt: toIsoOrNull(row.read_at),
    createdAt: toIso(row.created_at),
  };
}

/**
 * The migration may not have been applied yet. The answer is cached for the
 * life of the process: the table cannot appear and disappear during one deploy.
 */
let tablePresent: boolean | null = null;

async function notificationsAvailable(tx: Db): Promise<boolean> {
  if (tablePresent !== null) return tablePresent;
  const result = await tx.query<{ present: boolean }>(
    `SELECT to_regclass('public.notifications') IS NOT NULL AS present`,
  );
  tablePresent = result.rows[0]?.present === true;
  return tablePresent;
}

export interface NotificationQuery {
  page?: number;
  pageSize?: number;
  unreadOnly?: boolean;
}

export async function listNotifications(
  actor: Actor,
  query: NotificationQuery = {},
): Promise<Paged<AppNotification>> {
  const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 50);
  const page = Math.max(query.page ?? 1, 1);
  const unreadOnly = query.unreadOnly === true;

  return withActor(actor.id, async (tx) => {
    if (!(await notificationsAvailable(tx))) {
      return { items: [], total: 0, page, pageSize, pageCount: 1 };
    }

    const countResult = await tx.query<{ total: number | string }>(
      `SELECT count(*)::bigint AS total
         FROM public.notifications
        WHERE recipient_id = $1
          AND ($2::boolean IS FALSE OR read_at IS NULL)`,
      [actor.id, unreadOnly],
    );

    const listResult = await tx.query<NotificationRow>(
      `${SELECT_NOTIFICATION}
        WHERE n.recipient_id = $1
          AND ($2::boolean IS FALSE OR n.read_at IS NULL)
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT $3 OFFSET $4`,
      [actor.id, unreadOnly, pageSize, (page - 1) * pageSize],
    );

    const total = toNumber(countResult.rows[0]?.total ?? 0);
    return {
      items: listResult.rows.map(mapNotification),
      total,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
    };
  });
}

export async function countUnreadNotifications(actor: Actor): Promise<number> {
  return withActor(actor.id, async (tx) => {
    if (!(await notificationsAvailable(tx))) return 0;
    const result = await tx.query<{ total: number | string }>(
      `SELECT count(*)::bigint AS total
         FROM public.notifications
        WHERE recipient_id = $1 AND read_at IS NULL`,
      [actor.id],
    );
    return toNumber(result.rows[0]?.total ?? 0);
  });
}

export async function setNotificationRead(
  actor: Actor,
  notificationId: string,
  read: boolean,
): Promise<AppNotification> {
  return withActor(actor.id, async (tx) => {
    if (!(await notificationsAvailable(tx))) {
      throw notFound('Notification not found.');
    }

    const result = await tx.query<NotificationRow>(
      `UPDATE public.notifications
          SET read_at = CASE WHEN $2::boolean THEN now() ELSE NULL END
        WHERE id = $1 AND recipient_id = $3
        RETURNING id, kind, title, body, href, actor_id, course_id,
                  material_id, assignment_id, timetable_id, question_id,
                  request_id, read_at, created_at`,
      [notificationId, read, actor.id],
    );

    const row = result.rows[0];
    if (!row) throw notFound('Notification not found.');
    return mapNotification(row);
  });
}

/** Mark every unread notification as read. Returns how many changed. */
export async function markAllNotificationsRead(actor: Actor): Promise<number> {
  return withActor(actor.id, async (tx) => {
    if (!(await notificationsAvailable(tx))) return 0;
    const result = await tx.query(
      `UPDATE public.notifications
          SET read_at = now()
        WHERE recipient_id = $1 AND read_at IS NULL`,
      [actor.id],
    );
    return result.rowCount;
  });
}

export async function deleteNotification(actor: Actor, notificationId: string): Promise<void> {
  await withActor(actor.id, async (tx) => {
    if (!(await notificationsAvailable(tx))) {
      throw notFound('Notification not found.');
    }
    const result = await tx.query(
      `DELETE FROM public.notifications WHERE id = $1 AND recipient_id = $2`,
      [notificationId, actor.id],
    );
    if (result.rowCount === 0) throw notFound('Notification not found.');
  });
}
