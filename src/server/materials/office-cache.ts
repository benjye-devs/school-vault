/**
 * A tiny in-memory cache for Office files being read.
 *
 * Extracting a deck means downloading the object once and inflating its XML;
 * a slide with six pictures would otherwise fetch the whole file six times.
 * Entries are keyed by material and version, so a replaced file is never served
 * from a stale copy, and the cache is bounded in both size and age.
 */
import { getStorage } from '@/server/storage';

const MAX_ENTRIES = 6;
const TTL_MS = 5 * 60 * 1000;

const cache = new Map<string, { bytes: Buffer; storedAt: number }>();

export async function readOfficeBytes(material: {
  id: string;
  storagePath: string;
  updatedAt: string;
}): Promise<Buffer> {
  const key = `${material.id}:${material.updatedAt}`;
  const now = Date.now();

  const hit = cache.get(key);
  if (hit && now - hit.storedAt < TTL_MS) return hit.bytes;

  const bytes = await getStorage().get(material.storagePath);

  // Drop expired entries first, then the oldest one if still full.
  for (const [entryKey, entry] of cache) {
    if (now - entry.storedAt >= TTL_MS) cache.delete(entryKey);
  }
  if (cache.size >= MAX_ENTRIES) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].storedAt - b[1].storedAt)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  cache.set(key, { bytes, storedAt: now });

  return bytes;
}
