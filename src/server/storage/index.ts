/**
 * Private object storage.
 *
 * Two drivers implement the same interface:
 *
 *  - `supabase` — a private Supabase Storage bucket. Objects are uploaded and
 *    served with the service-role key from the server only; the browser never
 *    receives the key or a permanent public URL. Downloads are handed out as
 *    short-lived signed URLs.
 *  - `local`    — the filesystem, used for local development and tests.
 *
 * Objects are always written under a server-generated path. The uploaded file
 * name is kept in the database for display only and never used to build a
 * storage path.
 */
import { copyFile, mkdir, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '@/lib/env';
import { logServerError } from '@/server/logging';

export interface SignedUpload {
  signedUrl: string;
  token: string;
}

export interface StoredObjectInfo {
  size: number | null;
  contentType: string | null;
}

export interface StoredObjectMetadata {
  bucket: string;
  path: string;
  size: number | null;
  contentType: string | null;
}

export interface StorageDriver {
  readonly name: 'supabase' | 'local';
  readonly bucketName: string;
  put(objectPath: string, data: Buffer, contentType: string): Promise<void>;
  get(objectPath: string): Promise<Buffer>;
  /** Duplicate one stored object, without downloading it through the server. */
  copy(fromPath: string, toPath: string): Promise<void>;
  remove(objectPath: string): Promise<void>;
  exists(objectPath: string): Promise<boolean>;
  /**
   * A short-lived URL, or `null` when the driver cannot produce one and the
   * object must be streamed through the application instead.
   */
  signedUrl(objectPath: string, expiresInSeconds: number): Promise<string | null>;
  /**
   * A URL the browser can upload to directly, or `null` when the driver has no
   * browser-facing storage (the local filesystem during development).
   */
  createSignedUploadUrl(objectPath: string): Promise<SignedUpload | null>;
  /** Size and content type of a stored object, or `null` when it is missing. */
  stat(objectPath: string): Promise<StoredObjectInfo | null>;
  /** List object metadata only; never downloads object contents. */
  listObjects(): Promise<StoredObjectMetadata[]>;
  /** Read the first bytes of an object, for signature checks. */
  readHead(objectPath: string, length: number): Promise<Buffer>;
}

class LocalStorageDriver implements StorageDriver {
  readonly name = 'local' as const;
  readonly bucketName = 'local';
  private root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  private resolve(objectPath: string): string {
    const cleaned = objectPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const resolved = path.resolve(this.root, cleaned);
    if (resolved !== this.root && !resolved.startsWith(this.root + path.sep)) {
      throw new Error('Invalid storage path.');
    }
    return resolved;
  }

  async put(objectPath: string, data: Buffer): Promise<void> {
    const target = this.resolve(objectPath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }

  async get(objectPath: string): Promise<Buffer> {
    return readFile(this.resolve(objectPath));
  }

  async copy(fromPath: string, toPath: string): Promise<void> {
    const target = this.resolve(toPath);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(this.resolve(fromPath), target);
  }

  async remove(objectPath: string): Promise<void> {
    await rm(this.resolve(objectPath), { force: true });
  }

  async exists(objectPath: string): Promise<boolean> {
    try {
      const info = await stat(this.resolve(objectPath));
      return info.isFile();
    } catch {
      return false;
    }
  }

  async signedUrl(): Promise<string | null> {
    return null; // served through the application's own authorised route
  }

  async createSignedUploadUrl(): Promise<SignedUpload | null> {
    return null; // development uploads go through the application's own route
  }

  async stat(objectPath: string): Promise<StoredObjectInfo | null> {
    try {
      const info = await stat(this.resolve(objectPath));
      return info.isFile() ? { size: info.size, contentType: null } : null;
    } catch {
      return null;
    }
  }

  async listObjects(): Promise<StoredObjectMetadata[]> {
    const objects: StoredObjectMetadata[] = [];
    const walk = async (directory: string, prefix: string): Promise<void> => {
      const entries = await readdir(directory, { withFileTypes: true });
      await Promise.all(entries.map(async (entry) => {
        const absolutePath = path.join(directory, entry.name);
        const objectPath = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          await walk(absolutePath, objectPath);
        } else if (entry.isFile()) {
          const info = await stat(absolutePath);
          objects.push({
            bucket: this.bucketName,
            path: objectPath,
            size: info.size,
            contentType: null,
          });
        }
      }));
    };

    try {
      await walk(this.root, '');
    } catch (error) {
      if (
        error !== null
        && typeof error === 'object'
        && 'code' in error
        && error.code === 'ENOENT'
      ) {
        return [];
      }
      throw error;
    }
    return objects;
  }

  async readHead(objectPath: string, length: number): Promise<Buffer> {
    const handle = await open(this.resolve(objectPath), 'r');
    try {
      const buffer = Buffer.alloc(Math.max(length, 1));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }
}

class SupabaseStorageDriver implements StorageDriver {
  readonly name = 'supabase' as const;
  readonly bucketName: string;
  private client: import('@supabase/supabase-js').SupabaseClient;
  private bucket: string;

  constructor(url: string, serviceKey: string, bucket: string) {
    const { createClient } = require('@supabase/supabase-js') as typeof import('@supabase/supabase-js');
    this.client = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    this.bucket = bucket;
    this.bucketName = bucket;
  }

  async put(objectPath: string, data: Buffer, contentType: string): Promise<void> {
    const { error } = await this.client.storage
      .from(this.bucket)
      .upload(objectPath, data, { contentType, upsert: false });
    if (error) throw new Error(`Storage upload failed: ${error.message}`);
  }

  async get(objectPath: string): Promise<Buffer> {
    const { data, error } = await this.client.storage.from(this.bucket).download(objectPath);
    if (error || !data) {
      // Log the real failure (network, auth, missing bucket/object) before
      // masking it — callers surface a generic message to users.
      logServerError(error ?? new Error('Empty storage response'), {
        event: 'storage_get_failed',
        bucket: this.bucket,
        objectPath,
      });
      throw new Error('Storage object not found.');
    }
    return Buffer.from(await data.arrayBuffer());
  }

  async copy(fromPath: string, toPath: string): Promise<void> {
    // Supabase copies inside the bucket, so the file never travels through the
    // server. The service role is required, exactly like uploads and deletes.
    const { error } = await this.client.storage.from(this.bucket).copy(fromPath, toPath);
    if (error) throw new Error(`Storage copy failed: ${error.message}`);
  }

  async remove(objectPath: string): Promise<void> {
    const { error } = await this.client.storage.from(this.bucket).remove([objectPath]);
    if (error) throw new Error(`Storage delete failed: ${error.message}`);
  }

  async exists(objectPath: string): Promise<boolean> {
    const { data, error } = await this.client.storage.from(this.bucket).list(
      objectPath.split('/').slice(0, -1).join('/'),
      { search: objectPath.split('/').pop() },
    );
    if (error) return false;
    return (data ?? []).some((entry) => entry.name === objectPath.split('/').pop());
  }

  async signedUrl(objectPath: string, expiresInSeconds: number): Promise<string | null> {
    const { data, error } = await this.client.storage
      .from(this.bucket)
      .createSignedUrl(objectPath, expiresInSeconds);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  }

  async createSignedUploadUrl(objectPath: string): Promise<SignedUpload | null> {
    const { data, error } = await this.client.storage
      .from(this.bucket)
      .createSignedUploadUrl(objectPath);
    if (error || !data) {
      throw new Error(`Storage upload URL failed: ${error?.message ?? 'unknown error'}`);
    }
    return { signedUrl: data.signedUrl, token: data.token };
  }

  async stat(objectPath: string): Promise<StoredObjectInfo | null> {
    const { data, error } = await this.client.storage.from(this.bucket).info(objectPath);
    if (error || !data) return null;
    const rawSize: unknown = data.size;
    const parsedSize = typeof rawSize === 'number'
      ? rawSize
      : typeof rawSize === 'string'
        ? Number(rawSize)
        : NaN;
    const size = Number.isSafeInteger(parsedSize) && parsedSize >= 0 ? parsedSize : null;
    return { size, contentType: data.contentType ?? null };
  }

  async listObjects(): Promise<StoredObjectMetadata[]> {
    const objects: StoredObjectMetadata[] = [];
    const visited = new Set<string>();

    const walk = async (prefix: string): Promise<void> => {
      if (visited.has(prefix)) return;
      visited.add(prefix);
      let offset = 0;
      const pageSize = 1000;

      while (true) {
        const { data, error } = await this.client.storage.from(this.bucket).list(prefix, {
          limit: pageSize,
          offset,
          sortBy: { column: 'name', order: 'asc' },
        });
        if (error) throw new Error(`Storage metadata listing failed: ${error.message}`);
        const entries = data ?? [];

        for (const entry of entries) {
          const objectPath = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.id === null) {
            await walk(objectPath);
            continue;
          }
          const rawSize = entry.metadata?.size;
          const parsedSize = typeof rawSize === 'number'
            ? rawSize
            : typeof rawSize === 'string'
              ? Number(rawSize)
              : NaN;
          objects.push({
            bucket: this.bucketName,
            path: objectPath,
            size: Number.isSafeInteger(parsedSize) && parsedSize >= 0 ? parsedSize : null,
            contentType: typeof entry.metadata?.mimetype === 'string'
              ? entry.metadata.mimetype
              : null,
          });
        }

        if (entries.length < pageSize) break;
        offset += pageSize;
      }
    };

    await walk('');
    return objects;
  }

  async readHead(objectPath: string, length: number): Promise<Buffer> {
    const signed = await this.signedUrl(objectPath, 60);
    if (!signed) throw new Error('Storage object not found.');

    // Range keeps the function from downloading a whole presentation just to
    // check the first few bytes. If the server ignores the range, the full
    // response is still trimmed to the requested length.
    const response = await fetch(signed, {
      headers: { Range: `bytes=0-${Math.max(length - 1, 0)}` },
    });
    if (!response.ok) throw new Error('Storage object not found.');

    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.subarray(0, length);
  }
}

let driver: StorageDriver | null = null;

export function getStorage(): StorageDriver {
  if (driver) return driver;
  if (env.supabaseUrl && env.supabaseServiceKey) {
    driver = new SupabaseStorageDriver(env.supabaseUrl, env.supabaseServiceKey, env.storageBucket);
  } else {
    driver = new LocalStorageDriver(env.localStorageDir);
  }
  return driver;
}

/** Build a storage path from a generated material id. Never uses user input. */
export function buildMaterialPath(courseId: string, materialId: string, extension: string): string {
  const safeExtension = extension.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return `materials/${courseId}/${materialId}/file.${safeExtension}`;
}

/** Timetable documents live beside materials but are keyed by timetable id. */
export function buildTimetablePath(timetableId: string, extension: string): string {
  const safeExtension = extension.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return `timetables/${timetableId}/file.${safeExtension}`;
}

/** Assignment attachments are keyed by assignment and attachment id. */
export function buildAssignmentPath(
  assignmentId: string,
  attachmentId: string,
  extension: string,
): string {
  const safeExtension = extension.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return `assignments/${assignmentId}/${attachmentId}/file.${safeExtension}`;
}
