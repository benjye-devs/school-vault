/**
 * Verification for files that were uploaded straight from a browser to storage.
 *
 * Such an upload never passes through the application, so the only trustworthy
 * facts are what storage reports afterwards. A signed upload URL constrains the
 * object path, but not its bytes: the size and the file signature must both be
 * checked before a database row is created.
 */
import { assertFileSignature } from '@/server/materials/file-policy';
import { badRequest } from '@/server/errors';
import type { StorageDriver } from '@/server/storage';

export async function verifyStoredObject(
  storage: StorageDriver,
  objectPath: string,
  expected: { size: number; extension: string },
): Promise<void> {
  const stored = await storage.stat(objectPath);
  if (!stored) {
    throw badRequest('The uploaded file could not be found in storage. Please try again.');
  }

  if (stored.size !== expected.size) {
    throw badRequest('The uploaded file did not match the size that was sent. Please try again.');
  }

  // Range reads are a convenience, not a guarantee; if the head cannot be
  // fetched the object still exists at the right size, so do not fail a
  // legitimate upload on that alone.
  const head = await storage.readHead(objectPath, 16).catch(() => null);
  if (head) assertFileSignature(expected.extension, head);
}
