/**
 * Folder service.
 *
 * Folders are derived from `materials.topic`: the path "Week 1/Lectures" is a
 * folder called "Lectures" inside "Week 1". This service builds the tree,
 * counts what is inside each folder, and performs the administrator-only
 * operations behind the three-dot menu: rename, edit details, move contents,
 * copy contents and delete.
 *
 * The database is still the authority. Every query runs as the signed-in
 * actor, so row-level security decides which material (and therefore which
 * folder) is visible.
 */
import type { Actor, FolderNode, FolderTree, Material } from '@/lib/types';
import { withActor } from '@/server/db/client';
import { logServerError } from '@/server/logging';
import { AppError, badRequest, conflict, forbidden, notFound } from '@/server/errors';
import {
  ancestorsOf,
  folderKey,
  folderName,
  isSameOrDescendant,
  joinPath,
  normaliseFolderPath,
  parentPath,
  relativePath,
  splitPath,
} from '@/server/folders/path';
import { copyMaterials } from '@/server/services/materials';
import { getStorage } from '@/server/storage';

interface TopicRow {
  path: string;
  count: number | string;
}

interface FolderMetaRow {
  path: string;
  description: string | null;
}

function assertAdministrator(actor: Actor): void {
  if (actor.role !== 'admin') {
    throw forbidden('Only an administrator can manage folders.');
  }
}

async function assertCourseExists(actor: Actor, courseId: string): Promise<void> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ id: string }>(
      `SELECT id FROM public.courses WHERE id = $1`,
      [courseId],
    );
    return result.rows;
  });
  if (!rows[0]) throw notFound('That course was not found.');
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === '23505'
  );
}

/**
 * Folder descriptions live in `material_folders`, which arrives with migration
 * 0008. A deployment can briefly serve traffic before that migration is
 * applied, so the tree and the rename path tolerate the table being absent
 * instead of failing the whole course page. Nothing is lost: the folder tree
 * itself is derived from `materials.topic`.
 */
async function hasFolderMetadata(actor: Actor): Promise<boolean> {
  const result = await withActor(actor.id, async (tx) =>
    tx.query<{ present: boolean }>(
      `SELECT to_regclass('public.material_folders') IS NOT NULL AS present`,
    ),
  );
  return Boolean(result.rows[0]?.present);
}

/**
 * Read every topic in a course and turn the paths into a folder tree.
 *
 * Visibility is inherited from the material rows: a student only contributes
 * approved topics, so a folder that holds nothing but pending submissions is
 * not listed at all. Counts are direct counts; `totalFileCount` rolls up the
 * subfolders for the confirmation dialogs.
 */
export async function listFolderTree(actor: Actor, courseId: string): Promise<FolderTree> {
  const topicRows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<TopicRow>(
      `SELECT btrim(m.topic) AS path, count(*)::int AS count
         FROM public.materials m
        WHERE m.course_id = $1
          AND m.topic IS NOT NULL
          AND btrim(m.topic) <> ''
        GROUP BY btrim(m.topic)`,
      [courseId],
    );
    return result.rows;
  });

  const metaRows = (await hasFolderMetadata(actor))
    ? await withActor(actor.id, async (tx) => {
        const result = await tx.query<FolderMetaRow>(
          `SELECT path, description
             FROM public.material_folders
            WHERE course_id = $1`,
          [courseId],
        );
        return result.rows;
      })
    : [];

  const unfiled = await withActor(actor.id, async (tx) => {
    const result = await tx.query<{ count: number | string }>(
      `SELECT count(*)::int AS count
         FROM public.materials m
        WHERE m.course_id = $1
          AND (m.topic IS NULL OR btrim(m.topic) = '')`,
      [courseId],
    );
    return Number(result.rows[0]?.count ?? 0);
  });

  /** path key -> the cleanest spelling we have seen, and its direct file count. */
  const topics = new Map<string, { path: string; count: number }>();
  for (const row of topicRows) {
    const path = splitPath(row.path).join('/');
    if (!path) continue;
    const key = folderKey(path);
    const existing = topics.get(key);
    if (existing) {
      existing.count += Number(row.count);
    } else {
      topics.set(key, { path, count: Number(row.count) });
    }
  }

  // Every folder path, including ancestors that only exist because a descendant
  // was filed under them, e.g. "Week 1" for "Week 1/Lectures".
  const folderPaths = new Map<string, string>();
  for (const { path } of topics.values()) {
    folderPaths.set(folderKey(path), path);
    for (const ancestor of ancestorsOf(path)) {
      if (!folderPaths.has(folderKey(ancestor))) folderPaths.set(folderKey(ancestor), ancestor);
    }
  }

  const descriptions = new Map<string, string | null>();
  for (const meta of metaRows) {
    descriptions.set(folderKey(meta.path), meta.description);
  }

  const childCounts = new Map<string, Set<string>>();
  const totalCounts = new Map<string, number>();
  for (const key of folderPaths.keys()) totalCounts.set(key, 0);

  for (const [key, entry] of topics) {
    totalCounts.set(key, (totalCounts.get(key) ?? 0) + entry.count);
    for (const ancestor of ancestorsOf(entry.path)) {
      const ancestorKey = folderKey(ancestor);
      totalCounts.set(ancestorKey, (totalCounts.get(ancestorKey) ?? 0) + entry.count);
    }
  }

  for (const [key, path] of folderPaths) {
    const parent = parentPath(path);
    if (!parent) continue;
    const parentKey = folderKey(parent);
    const children = childCounts.get(parentKey) ?? new Set<string>();
    children.add(key);
    childCounts.set(parentKey, children);
  }

  const folders: FolderNode[] = [...folderPaths.entries()].map(([key, path]) => {
    const parent = parentPath(path);
    return {
      path,
      name: folderName(path),
      description: descriptions.get(key) ?? null,
      fileCount: topics.get(key)?.count ?? 0,
      totalFileCount: totalCounts.get(key) ?? 0,
      subfolderCount: childCounts.get(key)?.size ?? 0,
      parentPath: parent,
    };
  });

  folders.sort((a, b) => a.path.localeCompare(b.path));

  return {
    folders,
    paths: folders.map((folder) => folder.path),
    unfiledCount: unfiled,
  };
}

/** One folder from the tree, or a 404 when it has no visible material. */
export async function getFolderNode(
  actor: Actor,
  courseId: string,
  path: string,
): Promise<FolderNode> {
  const normalised = normaliseFolderPath(path);
  if (!normalised) throw notFound('That folder was not found.');
  const tree = await listFolderTree(actor, courseId);
  const node = tree.folders.find((folder) => folderKey(folder.path) === folderKey(normalised));
  if (!node) throw notFound('That folder was not found.');
  return node;
}

interface FolderMaterialRow {
  id: string;
  title: string;
  topic: string;
  storage_path: string;
}

async function materialsUnder(
  actor: Actor,
  courseId: string,
  path: string,
): Promise<FolderMaterialRow[]> {
  const rows = await withActor(actor.id, async (tx) => {
    const result = await tx.query<FolderMaterialRow>(
      `SELECT id, title, btrim(topic) AS topic, storage_path
         FROM public.materials
        WHERE course_id = $1
          AND (lower(btrim(topic)) = lower($2)
               OR lower(btrim(topic)) LIKE lower($2) || '/%')
        ORDER BY created_at DESC, id DESC`,
      [courseId, path],
    );
    return result.rows;
  });
  return rows;
}

async function deleteMetadataUnder(actor: Actor, courseId: string, path: string): Promise<void> {
  if (!(await hasFolderMetadata(actor))) return;
  await withActor(actor.id, async (tx) => {
    await tx.query(
      `DELETE FROM public.material_folders
        WHERE course_id = $1
          AND (path_key = lower($2) OR path_key LIKE lower($2) || '/%')`,
      [courseId, path],
    );
  });
}

/**
 * Rename a folder. Only the final segment changes; subfolders keep their names
 * and follow the folder because every topic beneath the old path is rewritten.
 */
export async function renameFolder(
  actor: Actor,
  courseId: string,
  path: string,
  name: string,
): Promise<FolderNode> {
  assertAdministrator(actor);
  await assertCourseExists(actor, courseId);

  const node = await getFolderNode(actor, courseId, path);
  const cleanName = name.replace(/\\/g, '/').trim();
  if (!cleanName) throw badRequest('Please give the folder a name.');
  if (splitPath(cleanName).length !== 1) {
    throw badRequest('A folder name cannot contain a slash. Move the folder instead.');
  }

  const destination = joinPath(parentPath(node.path), cleanName);
  if (!destination) throw badRequest('Please give the folder a name.');
  if (destination === node.path) return node;

  const tree = await listFolderTree(actor, courseId);
  const clash = tree.folders.find(
    (folder) =>
      folderKey(folder.path) === folderKey(destination) &&
      folderKey(folder.path) !== folderKey(node.path),
  );
  if (clash) {
    throw conflict(`A folder called “${clash.name}” already exists here.`);
  }

  const hasMetadata = await hasFolderMetadata(actor);

  try {
    await withActor(actor.id, async (tx) => {
      const updated = await tx.query(
        `UPDATE public.materials
            SET topic = $3 || substring(btrim(topic) from char_length($2) + 1)
          WHERE course_id = $1
            AND (lower(btrim(topic)) = lower($2)
                 OR lower(btrim(topic)) LIKE lower($2) || '/%')`,
        [courseId, node.path, destination],
      );

      if (hasMetadata) {
        await tx.query(
          `UPDATE public.material_folders
              SET path = $3 || substring(btrim(path) from char_length($2) + 1),
                  updated_by = $4
            WHERE course_id = $1
              AND (path_key = lower($2) OR path_key LIKE lower($2) || '/%')`,
          [courseId, node.path, destination, actor.id],
        );
      }

      await tx.query(
        `SELECT public.write_audit('folder.renamed', 'folder', $1, $2, $3)`,
        [
          destination,
          JSON.stringify({
            courseId,
            from: node.path,
            to: destination,
            files: updated.rowCount,
          }),
          actor.id,
        ],
      );
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict('Another folder already uses that name.');
    }
    throw error;
  }

  return getFolderNode(actor, courseId, destination);
}

export interface UpdateFolderDetailsInput {
  name?: string;
  description?: string | null;
}

/** Rename a folder and/or save its description. */
export async function updateFolderDetails(
  actor: Actor,
  courseId: string,
  path: string,
  input: UpdateFolderDetailsInput,
): Promise<FolderNode> {
  assertAdministrator(actor);
  await assertCourseExists(actor, courseId);

  let node = await getFolderNode(actor, courseId, path);

  if (input.name !== undefined && input.name.trim() !== node.name) {
    node = await renameFolder(actor, courseId, node.path, input.name);
  }

  if (input.description !== undefined) {
    if (!(await hasFolderMetadata(actor))) {
      throw new AppError(
        'Folder descriptions are not available yet. Apply the database migration and try again.',
        503,
        'migration_pending',
      );
    }
    const description = input.description?.trim() || null;
    await withActor(actor.id, async (tx) => {
      await tx.query(
        `INSERT INTO public.material_folders
           (course_id, path, description, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $4)
         ON CONFLICT (course_id, path_key)
         DO UPDATE SET description = EXCLUDED.description,
                       path = EXCLUDED.path,
                       updated_by = EXCLUDED.updated_by`,
        [courseId, node.path, description, actor.id],
      );
      await tx.query(
        `SELECT public.write_audit('folder.updated', 'folder', $1, $2, $3)`,
        [node.path, JSON.stringify({ courseId, description }), actor.id],
      );
    });
    node = await getFolderNode(actor, courseId, node.path);
  }

  return node;
}

export type DeleteFolderStrategy = 'unfile' | 'delete';

export interface DeleteFolderResult {
  files: number;
  strategy: DeleteFolderStrategy;
}

/**
 * Delete a folder.
 *
 * `unfile` is the safe default: the material keeps existing, direct files move
 * to the parent folder (or Unfiled) and subfolders are lifted to the same
 * parent. `delete` removes the files themselves, including stored objects.
 */
export async function deleteFolder(
  actor: Actor,
  courseId: string,
  path: string,
  strategy: DeleteFolderStrategy = 'unfile',
): Promise<DeleteFolderResult> {
  assertAdministrator(actor);
  await assertCourseExists(actor, courseId);

  const node = await getFolderNode(actor, courseId, path);
  const rows = await materialsUnder(actor, courseId, node.path);
  const parent = parentPath(node.path);

  if (strategy === 'delete') {
    await withActor(actor.id, async (tx) => {
      await tx.query(
        `SELECT public.write_audit('folder.deleted', 'folder', $1, $2, $3)`,
        [
          node.path,
          JSON.stringify({ courseId, mode: 'delete', files: rows.length }),
          actor.id,
        ],
      );
      await tx.query(
        `DELETE FROM public.materials
          WHERE course_id = $1
            AND (lower(btrim(topic)) = lower($2)
                 OR lower(btrim(topic)) LIKE lower($2) || '/%')`,
        [courseId, node.path],
      );
    });

    const storage = getStorage();
    await Promise.all(
      rows.map((row) =>
        storage
          .remove(row.storage_path)
          .catch((error) => logServerError(error, { event: 'storage_remove_failed', context: 'folder_delete' })),
      ),
    );
    await deleteMetadataUnder(actor, courseId, node.path);
    return { files: rows.length, strategy };
  }

  await withActor(actor.id, async (tx) => {
    for (const row of rows) {
      const suffix = relativePath(row.topic, node.path);
      const destination = joinPath(parent, suffix);
      await tx.query(`UPDATE public.materials SET topic = $2 WHERE id = $1`, [
        row.id,
        destination,
      ]);
    }
    await tx.query(
      `SELECT public.write_audit('folder.deleted', 'folder', $1, $2, $3)`,
      [
        node.path,
        JSON.stringify({ courseId, mode: 'unfile', files: rows.length, to: parent }),
        actor.id,
      ],
    );
  });

  await deleteMetadataUnder(actor, courseId, node.path);
  return { files: rows.length, strategy };
}

export interface FolderTransferResult {
  files: number;
}

/**
 * Move every file under a folder into another folder, preserving the folder's
 * internal structure. Passing `null` as the destination moves the files to the
 * top level / Unfiled.
 */
export async function moveFolderContents(
  actor: Actor,
  courseId: string,
  path: string,
  destination: string | null,
): Promise<FolderTransferResult> {
  assertAdministrator(actor);
  await assertCourseExists(actor, courseId);

  const node = await getFolderNode(actor, courseId, path);
  const target = normaliseFolderPath(destination);
  if (target && isSameOrDescendant(target, node.path)) {
    throw badRequest('A folder cannot be moved into itself.');
  }

  const rows = await materialsUnder(actor, courseId, node.path);

  await withActor(actor.id, async (tx) => {
    for (const row of rows) {
      const suffix = relativePath(row.topic, node.path);
      const newTopic = joinPath(target, suffix);
      await tx.query(`UPDATE public.materials SET topic = $2 WHERE id = $1`, [row.id, newTopic]);
    }
    await tx.query(
      `SELECT public.write_audit('folder.contents_moved', 'folder', $1, $2, $3)`,
      [
        node.path,
        JSON.stringify({ courseId, from: node.path, to: target, files: rows.length }),
        actor.id,
      ],
    );
  });

  await deleteMetadataUnder(actor, courseId, node.path);
  return { files: rows.length };
}

/**
 * Copy every file under a folder into another folder. Each copy is a new,
 * pending submission with its own stored object, exactly like copying a single
 * file.
 */
export async function copyFolderContents(
  actor: Actor,
  courseId: string,
  path: string,
  destination: string | null,
): Promise<FolderTransferResult> {
  assertAdministrator(actor);
  await assertCourseExists(actor, courseId);

  const node = await getFolderNode(actor, courseId, path);
  const target = normaliseFolderPath(destination);
  if (target && isSameOrDescendant(target, node.path)) {
    throw badRequest('A folder cannot be copied into itself.');
  }

  const rows = await materialsUnder(actor, courseId, node.path);

  // Group files by where they land so one call handles each destination folder.
  const groups = new Map<string | null, string[]>();
  for (const row of rows) {
    const suffix = relativePath(row.topic, node.path);
    const newTopic = joinPath(target, suffix);
    const group = groups.get(newTopic) ?? [];
    group.push(row.id);
    groups.set(newTopic, group);
  }

  let copied = 0;
  const copies: Material[] = [];
  for (const [topic, ids] of groups) {
    const result = await copyMaterials(actor, ids, topic);
    copied += result.length;
    copies.push(...result);
  }

  await withActor(actor.id, async (tx) => {
    await tx.query(
      `SELECT public.write_audit('folder.contents_copied', 'folder', $1, $2, $3)`,
      [
        node.path,
        JSON.stringify({ courseId, from: node.path, to: target, files: copied }),
        actor.id,
      ],
    );
  });

  return { files: copied };
}
