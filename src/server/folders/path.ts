/**
 * Folder paths.
 *
 * A folder is the `materials.topic` text. Nested folders use a forward slash:
 * "Week 1/Lectures". These helpers are the single source of truth for how a
 * path is normalised, compared and split, so the service layer and the
 * interface always agree on what a folder is called.
 */
import { badRequest } from '@/server/errors';

export const MAX_FOLDER_PATH = 300;
export const MAX_FOLDER_SEGMENT = 120;

/** The sentinel used in URLs and the material query for the Unfiled bucket. */
export const UNFILED_FOLDER = '__unfiled__';

/**
 * Clean a user-supplied folder path.
 *
 * Returns `null` for the Unfiled bucket. Throws a friendly error for a path
 * that cannot be stored safely: an empty segment, a traversal segment, a
 * control character or an over-long name.
 */
export function normaliseFolderPath(input: string | null | undefined): string | null {
  if (input === null || input === undefined) return null;

  const raw = String(input).replace(/\\/g, '/');
  if (/[\u0000-\u001f\u007f]/.test(raw)) {
    throw badRequest('A folder name cannot contain control characters.');
  }

  const segments = raw
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);

  for (const segment of segments) {
    if (segment === '.' || segment === '..') {
      throw badRequest('That is not a valid folder name.');
    }
    if (segment.length > MAX_FOLDER_SEGMENT) {
      throw badRequest(`A folder name cannot be longer than ${MAX_FOLDER_SEGMENT} characters.`);
    }
  }

  const path = segments.join('/');
  if (path.length > MAX_FOLDER_PATH) {
    throw badRequest(`A folder path cannot be longer than ${MAX_FOLDER_PATH} characters.`);
  }
  return path.length > 0 ? path : null;
}

/** The case-insensitive identity of a path. */
export function folderKey(path: string): string {
  return path.trim().toLowerCase();
}

/** The visible name of a folder, i.e. its final segment. */
export function folderName(path: string): string {
  const segments = splitPath(path);
  return segments[segments.length - 1] ?? path;
}

export function splitPath(path: string): string[] {
  return path
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

/** The folder that contains this one, or `null` at the top level. */
export function parentPath(path: string): string | null {
  const segments = splitPath(path);
  return segments.length > 1 ? segments.slice(0, -1).join('/') : null;
}

/** Join a parent path with a relative path, treating `null` as the root. */
export function joinPath(parent: string | null, child: string | null): string | null {
  const childSegments = child ? splitPath(child) : [];
  if (childSegments.length === 0) return parent ? normaliseFolderPath(parent) : null;
  if (!parent) return childSegments.join('/');
  return [...splitPath(parent), ...childSegments].join('/');
}

/** Is `path` equal to `ancestor`, or inside it? Case-insensitive. */
export function isSameOrDescendant(path: string, ancestor: string): boolean {
  const key = folderKey(path);
  const parent = folderKey(ancestor);
  return key === parent || key.startsWith(`${parent}/`);
}

/**
 * The part of `path` below `ancestor`, preserving the caller's spelling.
 * Returns an empty string when the two are the same folder.
 */
export function relativePath(path: string, ancestor: string): string {
  const pathSegments = splitPath(path);
  const ancestorSegments = splitPath(ancestor);
  if (ancestorSegments.length > pathSegments.length) return '';

  const matches = ancestorSegments.every(
    (segment, index) => folderKey(segment) === folderKey(pathSegments[index] ?? ''),
  );
  if (!matches) return '';
  return pathSegments.slice(ancestorSegments.length).join('/');
}

/** True when `path` is inside `folder` (not the folder itself). */
export function isInside(path: string, folder: string): boolean {
  return folderKey(path).startsWith(`${folderKey(folder)}/`);
}

/** Every ancestor of a path, outermost first: "A/B/C" -> ["A", "A/B"]. */
export function ancestorsOf(path: string): string[] {
  const segments = splitPath(path);
  const ancestors: string[] = [];
  for (let index = 1; index < segments.length; index += 1) {
    ancestors.push(segments.slice(0, index).join('/'));
  }
  return ancestors;
}
